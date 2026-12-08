import { useEffect, useState } from 'react';
import { AlertTriangle, Film, Image as ImageIcon } from 'lucide-react';
import { buildSignedUrl, ensureMediaSignature } from '../api';
import type { MediaSignature } from '../types';

interface ExerciseMediaProps {
  fileId: string;
  mediaType: 'video' | 'image';
  alt: string;
  mode?: 'thumb' | 'player';
  availability?: string;
  className?: string;
}

export function ExerciseMedia({
  fileId,
  mediaType,
  alt,
  mode = 'thumb',
  availability = 'disponivel',
  className = '',
}: ExerciseMediaProps) {
  const [sig, setSig] = useState<MediaSignature | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.matchMedia) {
      const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      setReducedMotion(mq.matches);
      const handler = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
      mq.addEventListener('change', handler);
      return () => mq.removeEventListener('change', handler);
    }
    return undefined;
  }, []);

  useEffect(() => {
    let active = true;
    setError(false);
    setLoaded(false);

    if (!fileId || availability === 'removido') {
      return () => {
        active = false;
      };
    }

    ensureMediaSignature()
      .then((s) => {
        if (active) setSig(s);
      })
      .catch(() => {
        if (active) setError(true);
      });

    return () => {
      active = false;
    };
  }, [fileId, availability]);

  if (availability === 'removido') {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-slate-900 text-slate-300 p-4 text-center ${className}`}
      >
        <AlertTriangle className="w-7 h-7 text-amber-400 mb-2" aria-hidden="true" />
        <span className="text-xs font-medium text-slate-200">Arquivo indisponível</span>
        <span className="text-xs text-slate-400 mt-0.5">Removido do Drive</span>
      </div>
    );
  }

  if (!fileId || error) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-slate-900 text-slate-300 p-4 text-center ${className}`}
      >
        {mediaType === 'image' ? (
          <ImageIcon className="w-7 h-7 text-purple-400 mb-1.5" aria-hidden="true" />
        ) : (
          <Film className="w-7 h-7 text-cyan-400 mb-1.5" aria-hidden="true" />
        )}
        <span className="text-xs text-slate-300">Prévia indisponível</span>
      </div>
    );
  }

  if (!sig) {
    return <div className={`animate-pulse bg-slate-800 ${className}`} />;
  }

  const thumbUrl = buildSignedUrl(`/api/thumb/${encodeURIComponent(fileId)}`, sig);
  const mediaUrl = buildSignedUrl(`/api/media/${encodeURIComponent(fileId)}`, sig);

  if (mode === 'player') {
    if (mediaType === 'image') {
      return (
        <div className={`relative bg-black flex items-center justify-center overflow-hidden ${className}`}>
          {!loaded && <div className="absolute inset-0 animate-pulse bg-slate-800" />}
          <img
            src={mediaUrl}
            alt={alt}
            decoding="async"
            onLoad={() => setLoaded(true)}
            onError={() => setError(true)}
            className={`w-full h-full max-h-[60dvh] object-contain transition-opacity duration-200 ${
              loaded ? 'opacity-100' : 'opacity-0'
            }`}
          />
        </div>
      );
    }

    return (
      <div className={`relative bg-black flex items-center justify-center overflow-hidden ${className}`}>
        <video
          key={mediaUrl}
          src={mediaUrl}
          poster={thumbUrl}
          controls
          playsInline
          loop={!reducedMotion}
          muted
          autoPlay={!reducedMotion}
          preload="metadata"
          onError={() => setError(true)}
          className="w-full aspect-video max-h-[60dvh] bg-black object-contain"
        />
      </div>
    );
  }

  return (
    <div className={`relative bg-slate-900 overflow-hidden ${className}`}>
      {!loaded && <div className="absolute inset-0 animate-pulse bg-slate-800" />}
      <img
        src={thumbUrl}
        alt={alt}
        loading="lazy"
        decoding="async"
        onLoad={() => setLoaded(true)}
        onError={() => setError(true)}
        className={`w-full h-full object-cover transition-opacity duration-200 ${
          loaded ? 'opacity-100' : 'opacity-0'
        }`}
      />
    </div>
  );
}
