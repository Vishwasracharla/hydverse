import { OnlineRoom } from '../../../web/src/game/online';

/** Voice clients without the 3D view, so one laptop can hold many. */
const rooms: OnlineRoom[] = [];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

Object.assign(window, {
  load: {
    async join(names: string[], code: string | null, mapHash: string): Promise<string> {
      for (const name of names) {
        const room: OnlineRoom = await OnlineRoom.enter(code ? { kind: 'join', code } : { kind: 'create' }, name, mapHash);
        code = room.welcome.code;
        rooms.push(room);
        const voice = room.voice!;
        while (voice.state !== 'ready') await wait(50);
        await voice.enableMic();
        voice.setMode('push');
        // Full loudness for everyone, as if standing together.
        const spots = () => new Map(room.roster.map((r) => [r.id, { x: 1, y: 0, z: 0 }]));
        setInterval(() => voice.update({ x: 0, y: 0, z: 0 }, 0, spots()), 100);
      }
      return code!;
    },
    talk: (i: number, on: boolean) => rooms[i]!.voice!.press(on),
    async stats() {
      let lost = 0;
      let received = 0;
      let concealed = 0;
      let samples = 0;
      let streams = 0;
      for (const room of rooms) {
        const peers = (room.voice as unknown as { peers: Map<string, { consumer: { getStats(): Promise<RTCStatsReport> } }> }).peers;
        for (const p of peers.values()) {
          streams++;
          for (const s of (await p.consumer.getStats()).values()) {
            if (s.type !== 'inbound-rtp') continue;
            lost += s.packetsLost ?? 0;
            received += s.packetsReceived ?? 0;
            concealed += (s.concealedSamples ?? 0) - (s.silentConcealedSamples ?? 0);
            samples += s.totalSamplesReceived ?? 0;
          }
        }
      }
      return { streams, lost, received, concealed, samples, states: rooms.map((r) => r.voice!.state) };
    },
  },
});
