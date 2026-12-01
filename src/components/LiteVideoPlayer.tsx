import React from 'react';

export interface LiteVideoPlayerProps extends Omit<React.VideoHTMLAttributes<HTMLVideoElement>, 'autoPlay' | 'preload'> {
  src: string;
  /** Lightweight WebP poster required so zero video bytes download prior to user play */
  poster: string;
}

/**
 * Quota-friendly HTML5 video player.
 * Strictly forbids autoplay and locks preload="none" with a lightweight WebP poster.
 */
export const LiteVideoPlayer: React.FC<LiteVideoPlayerProps> = ({
  src,
  poster,
  controls = true,
  playsInline = true,
  className = '',
  ...rest
}) => {
  return (
    <video
      src={src}
      poster={poster}
      preload="none"
      controls={controls}
      playsInline={playsInline}
      className={className}
      {...rest}
    />
  );
};
