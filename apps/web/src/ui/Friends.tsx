import { NAME_LENGTH, REPORT_REASONS, parseCode, type RosterEntry } from '@hydverse/protocol';
import { useEffect, useRef, useState } from 'react';
import { savedName, type Entry, type OnlineRoom } from '../game/online';
import type { MicState, Voice } from '../game/voice';

interface Props {
  online: OnlineRoom | null;
  busy: boolean;
  error: string | null;
  invited: string | null;
  build: string;
  talkKey: string;
  onEnter(entry: Entry, name: string): void;
  onLeave(): void;
  onClose(): void;
}

export function Friends(p: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  return (
    <dialog ref={dialog} className="friends" onClose={p.onClose} aria-labelledby="friends-title">
      <header>
        <h2 id="friends-title">{p.online ? 'Your room' : 'Play with friends'}</h2>
        <button type="button" onClick={() => dialog.current?.close()}>{p.online ? 'Back to game' : 'Close'}</button>
      </header>
      {p.error && <p className="chip alert" role="alert">{p.error}</p>}
      {p.online ? <InRoom {...p} online={p.online} /> : <Enter {...p} />}
    </dialog>
  );
}

function Enter({ busy, invited, onEnter }: Props) {
  const [name, setName] = useState(savedName);
  const [text, setText] = useState(invited ?? '');
  const [problem, setProblem] = useState('');
  const join = () => {
    const code = parseCode(text);
    if (!code) return setProblem('Enter the 8-letter code, or paste the whole invite link.');
    setProblem('');
    onEnter({ kind: 'join', code }, name);
  };
  const joinButton = <button type="submit" className={invited ? 'primary' : undefined} disabled={busy}>{busy ? 'Connecting…' : 'Join room'}</button>;
  return (
    <>
      <label>
        Your name
        <input type="text" value={name} maxLength={NAME_LENGTH} placeholder="Guest" autoComplete="nickname" onChange={(e) => setName(e.target.value)} />
      </label>
      <form className="join" onSubmit={(e) => { e.preventDefault(); join(); }}>
        <label>
          Invite code or link
          <input type="text" value={text} autoComplete="off" spellCheck={false} onChange={(e) => setText(e.target.value)} />
        </label>
        {joinButton}
      </form>
      {problem && <p role="alert">{problem}</p>}
      <p className="actions">
        <button type="button" className={invited ? undefined : 'primary'} disabled={busy} onClick={() => onEnter({ kind: 'create' }, name)}>
          {busy ? 'Connecting…' : 'Create a private room'}
        </button>
      </p>
      <p className="detail">
        Up to 8 people. Only people with the link can join. <a href="/privacy.html" target="_blank" rel="noreferrer">What this game stores</a>
      </p>
    </>
  );
}

const MIC_PROBLEM: Partial<Record<MicState, string>> = {
  denied: 'Your browser blocked the microphone. Allow it from the icon beside the address, then try again. You can still drive and listen.',
  missing: 'No microphone was found. Connect one, then try again. You can still drive and listen.',
  insecure: 'Browsers only allow microphones on secure pages. Open the https address that pnpm play:lan prints. You can still drive and listen.',
};

function VoicePanel({ voice, talkKey }: { voice: Voice; talkKey: string }) {
  if (voice.state === 'unavailable') return <p>Voice stopped working on the server. Driving is not affected.</p>;
  return (
    <>
      <div className="voice-row">
        {voice.mic === 'on' ? (
          <button type="button" onClick={() => voice.disableMic()}>Turn off microphone</button>
        ) : (
          <button type="button" className="primary" disabled={voice.mic === 'asking'} onClick={() => void voice.enableMic()}>
            {voice.mic === 'asking' ? 'Waiting for permission…' : 'Turn on microphone'}
          </button>
        )}
        <label>
          Talk
          <select value={voice.mode} onChange={(e) => voice.setMode(e.target.value as Voice['mode'])}>
            <option value="push">Hold {talkKey}</option>
            <option value="open">Always on, {talkKey} mutes</option>
          </select>
        </label>
      </div>
      {MIC_PROBLEM[voice.mic] && <p role="alert">{MIC_PROBLEM[voice.mic]}</p>}
      {voice.state === 'connecting' && <p role="status">Connecting voice…</p>}
      {voice.state === 'failed' && (
        <p role="alert">Voice could not connect. A firewall may be blocking port 2568. <button type="button" onClick={() => void voice.start()}>Try again</button></p>
      )}
      <p className="detail">People within 20 m can hear you, 3 m when you whisper and 40 m when you shout. Voices fade with distance. Nothing is recorded.</p>
    </>
  );
}

function Person({ person, voice }: { person: RosterEntry; voice: Voice }) {
  const [reporting, setReporting] = useState(false);
  const [result, setResult] = useState('');
  const { id, name } = person;
  const muted = voice.muted.has(id);
  const blocked = voice.blocked.has(id);
  const report = async (reason: number) => {
    setReporting(false);
    setResult((await voice.report(id, reason)) ? 'Reported and blocked. The report is saved on the computer running this game.' : 'The report could not be sent.');
  };
  return (
    <>
      <span className="person-actions">
        <button type="button" disabled={blocked} aria-pressed={muted} aria-label={`${muted ? 'Unmute' : 'Mute'} ${name}`} onClick={() => voice.mute(id, !muted)}>{muted ? 'Unmute' : 'Mute'}</button>
        <button type="button" aria-pressed={blocked} aria-label={`${blocked ? 'Unblock' : 'Block'} ${name}`} onClick={() => voice.block(id, !blocked)}>{blocked ? 'Unblock' : 'Block'}</button>
        <button type="button" aria-expanded={reporting} aria-label={`Report ${name}`} onClick={() => setReporting(!reporting)}>Report</button>
      </span>
      {reporting && (
        <span className="reasons" role="group" aria-label={`Why are you reporting ${name}?`}>
          {REPORT_REASONS.map((r, i) => <button type="button" key={r} onClick={() => void report(i)}>{r}</button>)}
        </span>
      )}
      {result && <span className="detail" role="status">{result}</span>}
    </>
  );
}

function InRoom({ online, build, talkKey, onLeave }: Props & { online: OnlineRoom }) {
  const field = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);
  const { welcome, roster, inviteLink } = online;
  const copy = async () => {
    // Browsers only offer the clipboard on secure addresses, which a home network address is not.
    try {
      await navigator.clipboard.writeText(inviteLink);
    } catch {
      field.current?.select();
      if (!document.execCommand('copy')) return;
    }
    setCopied(true);
  };
  const local = ['localhost', '127.0.0.1'].includes(window.location.hostname);
  return (
    <>
      <div className="join">
        <label>
          Invite link
          <input ref={field} type="text" readOnly value={inviteLink} onFocus={(e) => e.target.select()} />
        </label>
        <button type="button" className="primary" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy link'}</button>
      </div>
      <p>Code <strong data-testid="code">{welcome.code}</strong>, works until {new Date(welcome.expiresAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</p>
      {local && <p className="detail">This link only works on this computer. To invite someone on your Wi-Fi, start the game with pnpm play:lan and open the network address it prints.</p>}
      <h3>Voice</h3>
      {online.voice ? <VoicePanel voice={online.voice} talkKey={talkKey} /> : <p>This server is running without voice.</p>}
      <h3>In this room</h3>
      <ul className="roster">
        {roster.map((r) => (
          <li key={r.id}>
            <span>{r.name}{r.id === welcome.id && ' (you)'}{r.host && ' · host'}{r.away && ' · reconnecting'}</span>
            {online.voice && r.id !== welcome.id && !r.away && <Person person={r} voice={online.voice} />}
            {online.isHost && r.id !== welcome.id && !r.away && (
              <button type="button" aria-label={`Remove ${r.name}`} onClick={() => online.kick(r.id)}>Remove from room</button>
            )}
          </li>
        ))}
      </ul>
      {online.isHost ? (
        <label className="check">
          <input type="checkbox" checked={online.state.open} onChange={(e) => online.setOpen(e.target.checked)} />
          Let new people join with the link. Removing someone turns this off.
        </label>
      ) : !online.state.open && <p className="detail">The host has closed this room to new people.</p>}
      <p className="detail">Game {build} · server {welcome.build}</p>
      <p className="actions"><button type="button" onClick={onLeave}>Leave room</button></p>
    </>
  );
}
