import { useEffect, useRef, useState } from 'react';
import { loadImage } from '../utils/imageStore.ts';

interface BlobAwareImageProps {
  value: string;
  alt: string;
  className?: string;
  placeholderClassName?: string;
}

export function BlobAwareImage({
  value,
  alt,
  className,
  placeholderClassName,
}: BlobAwareImageProps) {
  const hostRef = useRef<HTMLSpanElement | null>(null);
  const [inView, setInView] = useState<boolean>(
    () => typeof IntersectionObserver === 'undefined'
  );
  const [resolvedSrc, setResolvedSrc] = useState<string>(
    value.startsWith('file://') ? '' : value
  );

  useEffect(() => {
    if (inView || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const el = hostRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '160px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [inView]);

  useEffect(() => {
    if (!inView) return;
    if (!value.startsWith('file://')) {
      setResolvedSrc(value);
      return;
    }
    let active = true;
    void loadImage(value).then((rec) => {
      if (!active || !rec?.dataUrl) return;
      setResolvedSrc(rec.dataUrl);
    });
    return () => {
      active = false;
    };
  }, [inView, value]);

  if (!inView || !resolvedSrc) {
    return (
      <span
        ref={hostRef}
        aria-hidden="true"
        className={
          placeholderClassName ??
          `${className ?? 'w-6 h-6 rounded-[4px]'} bg-[var(--bg-subtle)] border border-[var(--border-hairline)] shrink-0 inline-block`
        }
      />
    );
  }

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      className={className}
    />
  );
}
