import type { OnlineRoom } from '../game/online';

/** Shows the microphone's true state at all times, and who is talking nearby. */
export function VoiceChip({ online, talkKey }: { online: OnlineRoom; talkKey: string }) {
  const { voice, roster } = online;
  if (!voice || voice.state === 'unavailable') return null;
  const names = voice.speakers.map((id) => roster.find((r) => r.id === id)?.name).filter(Boolean);
  return (
    <div className="voice-chip">
      {voice.mic === 'on' ? (
        <p className="chip" data-testid="mic">
          {voice.state !== 'ready' ? 'Voice connecting…'
            : voice.talking ? <span className="live">{voice.mode === 'open' ? `Microphone live · ${talkKey} mutes` : 'You are talking'}</span>
              : voice.mode === 'open' ? `Muted · ${talkKey} unmutes` : `Hold ${talkKey} to talk`}
        </p>
      ) : (
        <button type="button" disabled={voice.mic === 'asking'} onClick={() => void voice.enableMic()}>Turn on microphone</button>
      )}
      {names.length > 0 && <p className="chip" role="status">{names.join(', ')} talking</p>}
    </div>
  );
}
