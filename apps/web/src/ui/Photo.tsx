import { useState } from 'react';
import { PHOTO_FOV } from '../game/camera';

interface Props {
  fov: number;
  online: boolean;
  photoKey: string;
  onFov(degrees: number): void;
  take(): Promise<Blob | null>;
  onClose(): void;
}

/** Controls for the hand-flown camera. */
export function Photo({ fov, online, photoKey, onFov, take, onClose }: Props) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const picture = await take().catch(() => null);
    setBusy(false);
    if (!picture) return setMessage('The picture could not be made. Try again.');
    const href = URL.createObjectURL(picture), a = document.createElement('a');
    a.href = href;
    a.download = `hydverse-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
    setMessage('Saved to your downloads.');
  };
  return (
    <section className="plate photo" aria-label="Photo mode">
      <label>
        Field of view
        <input type="range" min={PHOTO_FOV.min} max={PHOTO_FOV.max} step="1" value={Math.round(fov)} onChange={(e) => onFov(Number(e.target.value))} onPointerUp={(e) => e.currentTarget.blur()} />
        <output>{Math.round(fov)}°</output>
      </label>
      <button type="button" className="primary" disabled={busy} onClick={() => void save()}>Save picture</button>
      <button type="button" onClick={onClose}>Leave photo mode ({photoKey})</button>
      <p role="status">{message || `Drag to look. W A S D to move, E and Q for up and down, Shift for faster.${online ? ' Your room keeps going.' : ''}`}</p>
    </section>
  );
}
