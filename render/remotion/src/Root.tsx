import React from 'react';
import {Composition} from 'remotion';
import {Reel} from './Reel';
import type {ReelProps} from './types';

const FALLBACK: ReelProps = {
  fps: 30,
  width: 1080,
  height: 1920,
  font: 'Kufi',
  shots: [{duration: 3, text: 'Onion', at: 0.2}],
  audio: [],
};

export const RemotionRoot: React.FC = () => (
  <Composition
    id="Reel"
    component={Reel}
    durationInFrames={90}
    fps={30}
    width={1080}
    height={1920}
    defaultProps={FALLBACK}
    calculateMetadata={({props}) => {
      const fps = Number(props.fps) || 30;
      const total = (props.shots || []).reduce((sum, shot) => sum + (Number(shot.duration) || 0), 0);
      return {
        durationInFrames: Math.max(1, Math.round(total * fps)),
        fps,
        width: Number(props.width) || 1080,
        height: Number(props.height) || 1920,
      };
    }}
  />
);
