export type Shot = {
  image?: string;
  duration: number;
  text?: string;
  at?: number;
};

export type Track = {
  src: string;
  start: number;
  volume?: number;
};

export type ReelProps = {
  fps: number;
  width: number;
  height: number;
  shots: Shot[];
  audio: Track[];
  font?: string;
};
