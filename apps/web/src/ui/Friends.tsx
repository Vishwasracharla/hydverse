import { NAME_LENGTH, parseCode } from '@hydverse/protocol';
import { useEffect, useRef, useState } from 'react';
import { savedName, type Entry, type OnlineRoom } from '../game/online';

interface Props {
  online: OnlineRoom | null;
  busy: boolean;
  error: string | null;
  invited: string | null;
  build: string;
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
      <p className="detail">Up to 8 people. Only people with the link can join.</p>
    </>
  );
}

function InRoom({ online, build, onLeave }: Props & { online: OnlineRoom }) {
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
      <h3>In this room</h3>
      <ul className="roster">
        {roster.map((r) => (
          <li key={r.id}>
            {r.name}{r.id === welcome.id && ' (you)'}{r.host && ' · host'}{r.away && ' · reconnecting'}
          </li>
        ))}
      </ul>
      <p className="detail">Game {build} · server {welcome.build}</p>
      <p className="actions"><button type="button" onClick={onLeave}>Leave room</button></p>
    </>
  );
}
