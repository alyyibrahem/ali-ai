import React, {useEffect, useState} from 'react';
import {
  AbsoluteFill,
  Audio,
  Img,
  Sequence,
  continueRender,
  delayRender,
  interpolate,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import type {ReelProps, Shot} from './types';

// The Arabic face is bundled with the repo (render/fonts) and copied into
// public/ by render/engines.py, so a cloud runner has the same glyphs.
const fontFace = (family: string, file: string) =>
  `@font-face{font-family:'${family}';src:url('${staticFile(file)}') format('truetype');font-weight:700;font-display:block;}`;

const useBundledFont = (family: string, file: string) => {
  const [handle] = useState(() => delayRender(`font ${family}`));
  useEffect(() => {
    const style = document.createElement('style');
    style.textContent = fontFace(family, file);
    document.head.appendChild(style);
    document.fonts
      .load(`700 76px ${family}`)
      .then(() => continueRender(handle))
      .catch(() => continueRender(handle));
  }, [family, file, handle]);
};

const ShotView: React.FC<{shot: Shot; font: string}> = ({shot, font}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const at = Math.max(0, Math.round((Number(shot.at) || 0) * fps));
  const opacity = interpolate(frame, [at, at + Math.round(fps * 0.35)], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  return (
    <AbsoluteFill style={{backgroundColor: '#0a0a0b'}}>
      {shot.image ? (
        <Img
          src={staticFile(shot.image)}
          style={{position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover'}}
        />
      ) : null}
      {shot.text ? (
        <div
          dir="rtl"
          style={{
            position: 'absolute',
            left: 80,
            right: 80,
            top: 760,
            textAlign: 'center',
            color: '#d6b26a',
            fontFamily: `'${font}', sans-serif`,
            fontWeight: 700,
            fontSize: 76,
            lineHeight: 1.35,
            opacity,
          }}
        >
          {shot.text}
        </div>
      ) : null}
    </AbsoluteFill>
  );
};

export const Reel: React.FC<ReelProps> = ({shots, audio, font = 'Kufi'}) => {
  const {fps} = useVideoConfig();
  useBundledFont(font, 'NotoKufiArabic-Bold.ttf');

  let cursor = 0;
  const timeline = (shots || []).map((shot) => {
    const start = cursor;
    const frames = Math.max(1, Math.round((Number(shot.duration) || 0) * fps));
    cursor += frames;
    return {shot, start, frames};
  });

  return (
    <AbsoluteFill style={{backgroundColor: '#0a0a0b'}}>
      {timeline.map(({shot, start, frames}, index) => (
        <Sequence key={index} from={start} durationInFrames={frames}>
          <ShotView shot={shot} font={font} />
        </Sequence>
      ))}
      {(audio || []).map((track, index) => (
        <Sequence key={`a${index}`} from={Math.round((Number(track.start) || 0) * fps)}>
          <Audio src={staticFile(track.src)} volume={track.volume ?? 1} />
        </Sequence>
      ))}
    </AbsoluteFill>
  );
};
