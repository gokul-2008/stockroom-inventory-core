import React, { useEffect, useState } from 'react';
import { ImageOff } from 'lucide-react';

interface SafeImageProps {
  src: string;
  alt: string;
  className?: string;
  fallbackLabel?: string;
  eager?: boolean;
}

export const SafeImage: React.FC<SafeImageProps> = ({
  src,
  alt,
  className = 'h-full w-full object-cover',
  fallbackLabel = 'StockRoom Visual',
  eager = false,
}) => {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[#20232C] px-4 text-center">
        <ImageOff className="h-5 w-5 text-[#8A91A3]" aria-hidden="true" />
        <span className="font-mono text-xs text-[#9DA4B3]">{fallbackLabel}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
};

interface AmbientVideoProps {
  videoSrc: string;
  posterSrc: string;
  alt: string;
  className?: string;
}

export const AmbientVideo: React.FC<AmbientVideoProps> = ({
  videoSrc,
  posterSrc,
  alt,
  className = 'h-full w-full object-cover',
}) => {
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setPrefersReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  if (prefersReducedMotion || videoFailed) {
    return <SafeImage src={posterSrc} alt={alt} className={className} eager />;
  }

  return (
    <video
      autoPlay
      muted
      loop
      playsInline
      preload="metadata"
      poster={posterSrc}
      aria-label={alt}
      onError={() => setVideoFailed(true)}
      className={className}
    >
      <source src={videoSrc} type="video/mp4" />
    </video>
  );
};

interface ModuleVisualBannerProps {
  imageSrc: string;
  imageAlt: string;
  eyebrow: string;
  title: string;
  description: string;
  accentHex: string;
  metrics?: Array<{ label: string; value: string | number; accentClass?: string }>;
}

export const ModuleVisualBanner: React.FC<ModuleVisualBannerProps> = ({
  imageSrc,
  imageAlt,
  eyebrow,
  title,
  description,
  accentHex,
  metrics = [],
}) => {
  return (
    <section className="grid grid-cols-1 overflow-hidden rounded-md border border-[#DDDCD2] bg-[#FCFBF8] shadow-[0_1px_2px_rgba(32,35,44,0.03)] lg:grid-cols-12">
      <div className="relative min-h-[168px] overflow-hidden bg-[#20232C] lg:col-span-4">
        <SafeImage
          src={imageSrc}
          alt={imageAlt}
          fallbackLabel={title}
          className="h-full w-full object-cover transition-transform duration-500 hover:scale-[1.02]"
        />
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background: `linear-gradient(135deg, rgba(32,35,44,0.58) 0%, rgba(32,35,44,0.18) 60%, transparent 100%)`,
          }}
        />
        <div className="absolute bottom-3 left-3 rounded-sm bg-[#20232C]/85 px-2.5 py-1 backdrop-blur-xs">
          <span
            className="font-mono text-[11px] font-semibold tracking-wider uppercase"
            style={{ color: accentHex === '#20232C' || accentHex === '#4A2C5A' ? '#FCFBF8' : '#FCFBF8' }}
          >
            {eyebrow}
          </span>
        </div>
      </div>

      <div className="flex flex-col justify-between p-5 lg:col-span-8">
        <div>
          <h2 className="font-display text-base font-semibold text-[#20232C]">
            {title}
          </h2>
          <p className="mt-1.5 max-w-3xl text-xs leading-relaxed text-[#5B635E]">
            {description}
          </p>
        </div>

        {metrics.length > 0 && (
          <div className="mt-4 grid grid-cols-2 gap-4 border-t border-[#DDDCD2] pt-3.5 sm:grid-cols-3">
            {metrics.map((m) => (
              <div key={m.label}>
                <p className="text-xs text-[#5B635E]">{m.label}</p>
                <p
                  className={`mt-0.5 font-mono text-lg font-bold tabular-nums ${
                    m.accentClass || 'text-[#20232C]'
                  }`}
                >
                  {m.value}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};
