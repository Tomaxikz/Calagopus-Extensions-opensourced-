const POOL_SIZE = 8;
const GLYPHS = ['♪', '♫', '♩', '♬'];

export interface BeatNotes {
  emit: (strength: number, color: string) => void;
  dispose: () => void;
}

export const createBeatNotes = (layer: HTMLElement): BeatNotes => {
  const pool = Array.from({ length: POOL_SIZE }, () => {
    const note = document.createElement('span');
    note.className = 'ft-beat-note';
    note.setAttribute('aria-hidden', 'true');
    layer.appendChild(note);

    return note;
  });
  const animations: (Animation | null)[] = pool.map(() => null);
  let cursor = 0;

  return {
    emit: (strength, color) => {
      const index = cursor;
      cursor = (cursor + 1) % POOL_SIZE;
      const note = pool[index];
      animations[index]?.cancel();

      const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 0.9;
      const distance = 50 + strength * 70;
      const dx = Math.cos(angle) * distance;
      const dy = Math.sin(angle) * distance;
      const rotate = (Math.random() - 0.5) * 50;

      note.textContent = GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
      note.style.color = color;
      note.style.left = `${50 + (Math.random() - 0.5) * 30}%`;
      note.style.top = `${45 + (Math.random() - 0.5) * 20}%`;
      note.style.fontSize = `${1 + strength * 0.6}rem`;

      animations[index] = note.animate(
        [
          { transform: 'translate(-50%, -50%) scale(0.85) rotate(0deg)', opacity: 0.4 + strength * 0.55 },
          {
            transform: `translate(calc(-50% + ${dx.toFixed(1)}px), calc(-50% + ${dy.toFixed(1)}px)) scale(1.25) rotate(${rotate.toFixed(1)}deg)`,
            opacity: 0,
          },
        ],
        { duration: 1100, easing: 'ease-out', fill: 'forwards' },
      );
    },

    dispose: () => {
      animations.forEach((animation) => animation?.cancel());
      pool.forEach((note) => note.remove());
    },
  };
};
