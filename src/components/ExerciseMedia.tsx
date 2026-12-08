import { useEffect, useState } from 'react';
import { AlertTriangle, Film, Image as ImageIcon, RefreshCw } from 'lucide-react';
import { buildSignedUrl, ensureMediaSignature } from '../api';
import type { MediaMode, MediaSignature } from '../types';

interface ExerciseMediaProps {
  fileId: string;
  mediaType: 'video' | 'image';
  alt: string;
  mode?: 'thumb' | 'player';
  availability?: string;
  mediaMode?: MediaMode;
  publicLink?: number | null;
  className?: string;
}

export function ExerciseMedia({
  fileId,
  mediaType,
  alt,
  mode = 'thumb',
  availability = 'disponivel',
  mediaMode = 'proxy',
  publicLink = 0,
  className = '',
}: ExerciseMediaProps) {
  const [sig, setSig] = useState<MediaSignature | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const [embedThumbFallback, setEmbedThumbFallback] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(false);

  const useEmbed = mediaMode === 'embed' || (mediaMode === 'auto' && publicLink === 1);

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
    setEmbedThumbFallback(false);

    if (!fileId || availability === 'removido') {
      return () => {
        active = false;
      };
    }

    if (useEmbed && !embedThumbFallback) {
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
  }, [fileId, availability, useEmbed, embedThumbFallback, retryCount]);

  if (availability === 'removido') {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-slate-900 text-slate-300 p-4 text-center ${className}`}
      >
        <AlertTriangle className="w-7 h-7 text-amber-400 mb-2" aria-hidden="true" />
        <span className="text-xs font-medium text-slate-200">Arquivo indisponível</span>
        <span className="text-xs text-slate-300 mt-0.5">Removido do Drive</span>
      </div>
    );
  }

  if (!fileId) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-slate-900 text-slate-300 p-4 text-center ${className}`}
      >
        <Film className="w-7 h-7 text-cyan-400 mb-1.5" aria-hidden="true" />
        <span className="text-xs text-slate-300">Mídia não vinculada</span>
      </div>
    );
  }

  // Embed mode (zero bytes through server)
  if (useEmbed && !embedThumbFallback) {
    if (mode === 'player') {
      if (mediaType === 'image') {
        return (
          <div className={`relative bg-black flex items-center justify-center overflow-hidden ${className}`}>
            {!loaded && <div className="absolute inset-0 animate-pulse bg-slate-800" />}
            <img
              src={`https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w1200`}
              alt={alt}
              decoding="async"
              onLoad={() => setLoaded(true)}
              onError={() => setEmbedThumbFallback(true)}
              className={`w-full h-full max-h-[60dvh] object-contain transition-opacity duration-200 ${
                loaded ? 'opacity-100' : 'opacity-0'
              }`}
            />
          </div>
        );
      }

      return (
        <div className={`relative bg-black flex items-center justify-center overflow-hidden ${className}`}>
          <iframe
            src={`https://drive.google.com/file/d/${encodeURIComponent(fileId)}/preview`}
            title={alt}
            allow="autoplay"
            loading="lazy"
            className="w-full aspect-video max-h-[60dvh] border-0 bg-black"
          />
        </div>
      );
    }

    return (
      <div className={`relative bg-slate-900 overflow-hidden ${className}`}>
        {!loaded && <div className="absolute inset-0 animate-pulse bg-slate-800" />}
        <img
          src={`https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w480`}
          alt={alt}
          loading="lazy"
          decoding="async"
          onLoad={() => setLoaded(true)}
          onError={() => setEmbedThumbFallback(true)}
          className={`w-full h-full object-cover transition-opacity duration-200 ${
            loaded ? 'opacity-100' : 'opacity-0'
          }`}
        />
      </div>
    );
  }

  if (error) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-slate-900 text-slate-300 p-4 text-center gap-2 ${className}`}
      >
        {mediaType === 'image' ? (
          <ImageIcon className="w-7 h-7 text-purple-400" aria-hidden="true" />
        ) : (
          <Film className="w-7 h-7 text-cyan-400" aria-hidden="true" />
        )}
        <span className="text-xs text-slate-200 max-w-xs">
          {mode === 'player'
            ? 'Mídia temporariamente indisponível (limite do Google). Tente novamente mais tarde.'
            : 'Prévia indisponível'}
        </span>
        {mode === 'player' && (
          <button
            type="button"
            onClick={() => setRetryCount((c) => c + 1)}
            className="min-h-11 px-4 rounded-xl bg-slate-800 active:bg-slate-700 text-xs font-semibold text-white inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-4 h-4" />
            Tentar novamente
          </button>
        )}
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
          key={`${mediaUrl}-${retryCount}`}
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
