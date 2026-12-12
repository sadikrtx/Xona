interface VoiceOrbProps {
  size?: 'hero' | 'modal' | 'auth' | 'stage' | 'sm';
  mode?: 'active' | 'silent';
  showWaveform?: boolean;
  className?: string;
}

const WAVE_BARS = [
  { height: 22, delay: '0s', duration: '1.15s' },
  { height: 38, delay: '0.18s', duration: '1.35s' },
  { height: 54, delay: '0.06s', duration: '1.05s' },
  { height: 68, delay: '0.28s', duration: '1.25s' },
  { height: 46, delay: '0.12s', duration: '1.4s' },
  { height: 74, delay: '0.22s', duration: '1.1s' },
  { height: 58, delay: '0.35s', duration: '1.3s' },
  { height: 40, delay: '0.09s', duration: '1.2s' },
  { height: 24, delay: '0.26s', duration: '1.45s' },
];

const SIZE_CLASSES: Record<NonNullable<VoiceOrbProps['size']>, string> = {
  hero: 'w-[220px] h-[220px] sm:w-[260px] sm:h-[260px] lg:w-[300px] lg:h-[300px]',
  modal: 'w-[220px] h-[220px] sm:w-[268px] sm:h-[268px]',
  auth: 'w-[176px] h-[176px] sm:w-[224px] sm:h-[224px]',
  stage: 'w-[148px] h-[148px] sm:w-[176px] sm:h-[176px]',
  sm: 'w-[64px] h-[64px]',
};

export function VoiceOrb({
  size = 'hero',
  mode = 'active',
  showWaveform = true,
  className = '',
}: VoiceOrbProps) {
  const isSilent = mode === 'silent';

  return (
    <div className={`relative flex flex-col items-center justify-center ${className}`}>
      {/* Orb stage */}
      <div className={`relative flex items-center justify-center ${SIZE_CLASSES[size]}`}>
        {/* Soft ambient marigold + teal atmospheric aura */}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute -inset-8 rounded-full blur-3xl transition-opacity ${
            isSilent ? 'opacity-25' : 'opacity-65'
          }`}
          style={{
            background:
              'radial-gradient(circle at 38% 35%, rgba(233, 164, 38, 0.42) 0%, rgba(14, 107, 92, 0.55) 48%, rgba(6, 35, 30, 0) 75%)',
          }}
        />

        {/* Two pulsing expanding rings */}
        {!isSilent && (
          <>
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-full border border-[#E9A426]/45 animate-xona-ring-1"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-full border border-[#0E6B5C]/60 animate-xona-ring-2"
            />
          </>
        )}

        {/* Silent subtle halo */}
        {isSilent && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -inset-3 rounded-full border border-[#FAF6F0]/10"
          />
        )}

        {/* Main multi-layered radial gradient sphere */}
        <div
          className={`relative h-full w-full overflow-hidden rounded-full border border-[#FAF6F0]/20 shadow-[0_24px_80px_-12px_rgba(14,107,92,0.85),0_0_50px_-10px_rgba(233,164,38,0.4)] ${
            isSilent ? 'opacity-80' : 'animate-xona-breathe'
          }`}
          style={{
            background: isSilent
              ? 'radial-gradient(circle at 34% 28%, rgba(233, 164, 38, 0.25) 0%, rgba(14, 107, 92, 0.72) 45%, rgba(6, 35, 30, 0.96) 86%)'
              : 'radial-gradient(circle at 30% 26%, #F6C868 0%, #E9A426 24%, #0E6B5C 60%, #06231E 92%)',
          }}
        >
          {/* Secondary fluid teal sheen */}
          <div
            aria-hidden="true"
            className="absolute inset-0 rounded-full"
            style={{
              background:
                'radial-gradient(circle at 74% 74%, rgba(47, 191, 113, 0.34) 0%, rgba(14, 107, 92, 0.28) 40%, transparent 72%)',
            }}
          />

          {/* Glass specular crescent */}
          <div
            aria-hidden="true"
            className="absolute inset-[6%] rounded-full border border-[#FAF6F0]/20"
            style={{
              background:
                'linear-gradient(155deg, rgba(250, 246, 240, 0.24) 0%, rgba(250, 246, 240, 0.04) 36%, transparent 62%)',
            }}
          />

          {/* Inner voice waveform bars */}
          {showWaveform && !isSilent && size !== 'sm' && (
            <div
              aria-hidden="true"
              className="absolute inset-0 flex items-center justify-center gap-1.5 sm:gap-2 px-6"
            >
              {WAVE_BARS.map((bar, idx) => (
                <span
                  key={idx}
                  className="w-1 sm:w-1.5 rounded-full bg-[#FAF6F0]/90 shadow-[0_0_12px_rgba(233,164,38,0.55)] animate-xona-wave"
                  style={{
                    height: `${Math.round(bar.height * (size === 'auth' ? 0.65 : 0.85))}px`,
                    animationDelay: bar.delay,
                    animationDuration: bar.duration,
                  }}
                />
              ))}
            </div>
          )}

          {/* Silent inner flat line */}
          {isSilent && (
            <div aria-hidden="true" className="absolute inset-0 flex items-center justify-center px-8">
              <div className="h-[2px] w-full rounded-full bg-[#FAF6F0]/35" />
            </div>
          )}
        </div>
      </div>

      {/* External waveform reflection under hero/modal orb */}
      {showWaveform && !isSilent && (size === 'hero' || size === 'modal') && (
        <div
          aria-hidden="true"
          className="mt-6 flex items-center justify-center gap-1.5 h-8"
        >
          {[14, 24, 18, 30, 22, 32, 20, 28, 16, 22, 12].map((h, i) => (
            <span
              key={i}
              className="w-1 rounded-full bg-gradient-to-t from-[#0E6B5C] via-[#E9A426] to-[#FAF6F0] animate-xona-wave"
              style={{
                height: `${h}px`,
                animationDelay: `${(i * 0.11).toFixed(2)}s`,
                animationDuration: `${(1.1 + (i % 4) * 0.16).toFixed(2)}s`,
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
