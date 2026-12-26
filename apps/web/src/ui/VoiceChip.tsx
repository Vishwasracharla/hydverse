import { VOICE_RANGE, type VoiceStyle } from '@hydverse/protocol';
import type { OnlineRoom } from '../game/online';

function Mic({ off }: { off: boolean }) {
  return (
    <svg className="mic" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="5.5" y="1.5" width="5" height="8" rx="2.5" />
      <path d="M3 7.5a5 5 0 0 0 10 0M8 12.5V15" />
      {off && <path d="M2 2l12 12" />}
    </svg>
  );
}

const CARRIES = Object.fromEntries(Object.entries(VOICE_RANGE).map(([style, m]) => [style, `${{ whisper: 'Whisper', normal: 'Normal voice', shout: 'Shout' }[style as VoiceStyle]} · ${m} m`])) as Record<VoiceStyle, string>;

/** Shows the microphone's true state at all times, and who is talking nearby. */
export function VoiceChip({ online, talkKey, voiceKey }: { online: OnlineRoom; talkKey: string; voiceKey: string }) {
  const { voice, roster } = online;
  if (!voice || voice.state === 'unavailable') return null;
  const names = voice.speakers.map((id) => roster.find((r) => r.id === id)?.name).filter(Boolean);
  return (
    <div className="voice">
      {voice.mic === 'on' && <button type="button" className="quiet" onClick={() => voice.nextStyle()} title={`Press ${voiceKey} to change`}>{CARRIES[voice.style]}</button>}
      {names.length > 0 && <p className="plate small" role="status">{names.join(', ')} talking</p>}
      {voice.mic === 'on' ? (
        <p className={`plate small${voice.talking ? ' live' : ''}`} data-testid="mic">
          <Mic off={!voice.talking && voice.mode === 'open'} />
          {voice.state !== 'ready' ? 'Voice connecting…'
            : voice.talking ? (voice.mode === 'open' ? `Microphone live · ${talkKey} mutes` : 'You are talking')
              : voice.mode === 'open' ? `Muted · ${talkKey} unmutes` : `Hold ${talkKey} to talk`}
        </p>
      ) : (
        <button type="button" className="quiet" disabled={voice.mic === 'asking'} onClick={() => void voice.enableMic()}><Mic off />Turn on microphone</button>
      )}
    </div>
  );
}
