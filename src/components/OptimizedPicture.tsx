import React from 'react';

export interface OptimizedPictureProps extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  src: string;
  alt: string;
  fallbackSrc?: string;
  avifSrcSet?: string;
  webpSrcSet?: string;
  srcSet?: string;
  sizes?: string;
  /** Set true ONLY for above-the-fold LCP hero/brand images */
  priority?: boolean;
  /** Optional wrapper className for <picture> */
  pictureClassName?: string;
}

const isInlineOrBlobUrl = (url: string): boolean => {
  if (!url) return true;
  const trimmed = url.trim().toLowerCase();
  return trimmed.startsWith('data:') || trimmed.startsWith('blob:');
};

/**
 * Responsive <picture> component prioritized for ultra-low bandwidth mobile networks.
 * Emits AVIF -> WebP -> raster fallback sources when provided, enforces async decoding,
 * lazy-loading below-the-fold, and fetchPriority="high" for LCP assets.
 */
export const OptimizedPicture: React.FC<OptimizedPictureProps> = ({
  src,
  alt,
  fallbackSrc,
  avifSrcSet,
  webpSrcSet,
  srcSet,
  sizes,
  priority = false,
  pictureClassName,
  loading,
  decoding,
  fetchPriority,
  onError,
  ...imgProps
}) => {
  const safeSrc = src || fallbackSrc || '';
  const skipSources = isInlineOrBlobUrl(safeSrc);

  const resolvedLoading = loading ?? (priority ? 'eager' : 'lazy');
  const resolvedDecoding = decoding ?? 'async';
  const resolvedFetchPriority = fetchPriority ?? (priority ? 'high' : 'auto');

  const handleError: React.ReactEventHandler<HTMLImageElement> = (e) => {
    if (fallbackSrc) {
      const target = e.currentTarget;
      if (target.dataset.fallbackApplied !== '1' && target.src !== fallbackSrc) {
        target.dataset.fallbackApplied = '1';
        target.src = fallbackSrc;
      }
    }
    onError?.(e);
  };

  return (
    <picture className={pictureClassName}>
      {!skipSources && avifSrcSet && (
        <source type="image/avif" srcSet={avifSrcSet} sizes={sizes} />
      )}
      {!skipSources && webpSrcSet && (
        <source type="image/webp" srcSet={webpSrcSet} sizes={sizes} />
      )}
      <img
        src={safeSrc}
        alt={alt}
        srcSet={!skipSources ? srcSet : undefined}
        sizes={!skipSources ? sizes : undefined}
        loading={resolvedLoading}
        decoding={resolvedDecoding}
        fetchPriority={resolvedFetchPriority}
        onError={handleError}
        {...imgProps}
      />
    </picture>
  );
};
