import React from 'react';

export function IndraprasthaLogo({ className = 'w-9 h-9' }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
      <rect x="2" y="2" width="44" height="44" rx="10" fill="#14532D" />
      <rect x="5" y="5" width="38" height="38" rx="7" stroke="#D97706" strokeWidth="1.25" strokeOpacity="0.65" />
      <path
        d="M24 11C21.5 16 19 19.5 19 24.5C19 28.5 21.2 31.5 24 33C26.8 31.5 29 28.5 29 24.5C29 19.5 26.5 16 24 11Z"
        fill="#FBBF24"
        fillOpacity="0.92"
      />
      <path
        d="M15 21C16.5 26 19 29.5 23 31.5C18.5 31.5 14.5 28.5 13 24C12.5 22.5 13.5 20.5 15 21Z"
        fill="#FFFFFF"
        fillOpacity="0.9"
      />
      <path
        d="M33 21C31.5 26 29 29.5 25 31.5C29.5 31.5 33.5 28.5 35 24C35.5 22.5 34.5 20.5 33 21Z"
        fill="#FFFFFF"
        fillOpacity="0.9"
      />
      <path d="M14 36H34" stroke="#FBBF24" strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  );
}

export function PureVegIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" className={className} aria-label="Pure Vegetarian" role="img">
      <rect x="1.5" y="1.5" width="17" height="17" rx="3" fill="#FFFFFF" stroke="#15803D" strokeWidth="1.75" />
      <circle cx="10" cy="10" r="4.5" fill="#15803D" />
    </svg>
  );
}

export function DishIllustrationFallback({ categoryName, dishName }: { categoryName: string; dishName: string }) {
  return (
    <div className="w-full h-full bg-gradient-to-br from-emerald-950 via-emerald-900 to-stone-900 flex flex-col items-center justify-center p-5 text-center select-none">
      <svg viewBox="0 0 64 64" className="w-12 h-12 text-amber-400/90 mb-2.5" fill="none" aria-hidden="true">
        <circle cx="32" cy="34" r="20" stroke="currentColor" strokeWidth="2" />
        <circle cx="32" cy="34" r="14" stroke="currentColor" strokeWidth="1.2" strokeDasharray="3 3" />
        <path d="M22 22C24 17 28 14 32 14C36 14 40 17 42 22" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        <path d="M26 34C26 30.686 28.686 28 32 28C35.314 28 38 30.686 38 34" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
      <p className="text-[11px] tracking-widest uppercase text-amber-300/90 font-medium">{categoryName}</p>
      <p className="text-sm font-display text-white mt-1 line-clamp-2">{dishName}</p>
    </div>
  );
}
