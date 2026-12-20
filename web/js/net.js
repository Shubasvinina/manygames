const ICE = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

export class HostNet {
  constructor({ sendSignal, sendRelay, onMessage, onStateChange, onPeerOffer }) {
    this.sendSignal = sendSignal;
    this.sendRelay = sendRelay;
    this.onMessage = onMessage;
    this.onStateChange = onStateChange;
    this.onPeerOffer = onPeerOffer;
    this.peers = new Map();
  }

  ensurePeer(pid) {
    let peer = this.peers.get(pid);
    if (!peer) {
      peer = { pc: null, dc: null, mode: 'relay', pendingIce: [] };
      this.peers.set(pid, peer);
    }
    return peer;
  }

  async handleSignal(from, data) {
    if (!data) return;
    const peer = this.ensurePeer(from);
    try {
      if (data.sdp && data.sdp.type === 'offer') {
        this.setMode(from, 'relay');
        this.closePeerPc(peer);
        const pc = new RTCPeerConnection(ICE);
        peer.pc = pc;
        peer.pendingIce = [];
        pc.onicecandidate = (e) => {
          if (e.candidate) this.sendSignal(from, { ice: e.candidate });
        };
        pc.ondatachannel = (e) => this.attachDC(from, peer, e.channel);
        pc.onconnectionstatechange = () => {
          if (['failed', 'disconnected', 'closed'].includes(pc.connectionState)) {
            if (peer.mode === 'direct') this.setMode(from, 'relay');
          }
        };
        await pc.setRemoteDescription(data.sdp);
        for (const c of peer.pendingIce) {
          try {
            await pc.addIceCandidate(c);
          } catch {}
        }
        peer.pendingIce = [];
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        this.sendSignal(from, { sdp: pc.localDescription });
        if (this.onPeerOffer) this.onPeerOffer(from);
      } else if (data.ice) {
        if (peer.pc && peer.pc.remoteDescription) {
          try {
            await peer.pc.addIceCandidate(data.ice);
          } catch {}
        } else {
          peer.pendingIce.push(data.ice);
        }
      }
    } catch (e) {
      console.warn('signal error', e);
    }
  }

  attachDC(pid, peer, dc) {
    peer.dc = dc;
    dc.onopen = () => this.setMode(pid, 'direct');
    dc.onmessage = (e) => {
      try {
        this.onMessage(pid, JSON.parse(e.data));
      } catch {}
    };
    dc.onclose = () => {
      if (peer.mode === 'direct') this.setMode(pid, 'relay');
      if (peer.dc === dc) peer.dc = null;
    };
    dc.onerror = () => {};
  }

  setMode(pid, mode) {
    const peer = this.peers.get(pid);
    if (!peer || peer.mode === mode) return;
    peer.mode = mode;
    if (this.onStateChange) this.onStateChange(pid, mode);
  }

  send(pid, msg) {
    const peer = this.ensurePeer(pid);
    const text = JSON.stringify(msg);
    if (peer.dc && peer.dc.readyState === 'open') {
      try {
        peer.dc.send(text);
        return;
      } catch {}
    }
    this.sendRelay(pid, msg);
  }

  closePeerPc(peer) {
    try {
      if (peer.dc) peer.dc.close();
    } catch {}
    try {
      if (peer.pc) peer.pc.close();
    } catch {}
    peer.dc = null;
    peer.pc = null;
    peer.mode = 'relay';
  }

  removePeer(pid) {
    const peer = this.peers.get(pid);
    if (peer) {
      this.closePeerPc(peer);
      this.peers.delete(pid);
    }
  }

  destroy() {
    for (const pid of [...this.peers.keys()]) this.removePeer(pid);
  }
}

export class GuestNet {
  constructor({ hostPid, sendSignal, sendRelay, onMessage, onStateChange }) {
    this.hostPid = hostPid;
    this.sendSignal = sendSignal;
    this.sendRelay = sendRelay;
    this.onMessage = onMessage;
    this.onStateChange = onStateChange;
    this.mode = 'relay';
    this.dc = null;
    this.pc = null;
    this.pendingIce = [];
    this.destroyed = false;
  }

  async connect() {
    this.destroyed = false;
    try {
      const pc = new RTCPeerConnection(ICE);
      this.pc = pc;
      const dc = pc.createDataChannel('game');
      this.dc = dc;
      dc.onopen = () => this.setMode('direct');
      dc.onmessage = (e) => {
        let data;
        try {
          data = JSON.parse(e.data);
        } catch {
          return;
        }
        this.onMessage(this.hostPid, data);
      };
      dc.onclose = () => {
        if (!this.destroyed && this.mode === 'direct') this.setMode('relay');
      };
      pc.onicecandidate = (e) => {
        if (e.candidate) this.sendSignal(this.hostPid, { ice: e.candidate });
      };
      pc.onconnectionstatechange = () => {
        if (['failed', 'disconnected', 'closed'].includes(pc.connectionState)) {
          if (this.mode === 'direct') this.setMode('relay');
        }
      };
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      this.sendSignal(this.hostPid, { sdp: pc.localDescription });
    } catch (e) {
      console.warn('webrtc error', e);
      this.setMode('relay');
    }
  }

  async handleSignal(data) {
    if (!data || !this.pc) return;
    try {
      if (data.sdp && data.sdp.type === 'answer') {
        await this.pc.setRemoteDescription(data.sdp);
        for (const c of this.pendingIce) {
          try {
            await this.pc.addIceCandidate(c);
          } catch {}
        }
        this.pendingIce = [];
      } else if (data.ice) {
        if (this.pc.remoteDescription) {
          try {
            await this.pc.addIceCandidate(data.ice);
          } catch {}
        } else {
          this.pendingIce.push(data.ice);
        }
      }
    } catch (e) {
      console.warn('signal error', e);
    }
  }

  setMode(mode) {
    if (this.mode === mode) return;
    this.mode = mode;
    if (this.onStateChange) this.onStateChange(this.hostPid, mode);
  }

  send(msg) {
    const text = JSON.stringify(msg);
    if (this.dc && this.dc.readyState === 'open') {
      try {
        this.dc.send(text);
        return;
      } catch {}
    }
    this.sendRelay(this.hostPid, msg);
  }

  destroy() {
    this.destroyed = true;
    try {
      if (this.dc) this.dc.close();
    } catch {}
    try {
      if (this.pc) this.pc.close();
    } catch {}
    this.dc = null;
    this.pc = null;
  }
}
