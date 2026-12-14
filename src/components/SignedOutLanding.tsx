import React from 'react';
import { Headphones, Lock, BookOpen } from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';

interface SignedOutLandingProps {
  coverArtUrl: string;
  title: string;
  onSignIn: () => void;
  isSigningIn: boolean;
  notice: string | null;
}

export const SignedOutLanding: React.FC<SignedOutLandingProps> = ({
  coverArtUrl,
  title,
  onSignIn,
  isSigningIn,
  notice,
}) => {
  return (
    <div className="min-h-dvh bg-[#0D110F] text-[#F3EFE6] flex flex-col">
      <header className="flex items-center justify-between gap-4 px-5 py-4 sm:px-8 border-b border-white/8">
        <span className="font-serif text-xl font-semibold tracking-tight text-[#F3EFE6] whitespace-nowrap shrink-0">
          Auralia
        </span>
        <div className="flex items-center gap-3 shrink-0">
          <PWAInstallButton />
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-5 py-10 sm:px-8">
        <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          <div className="lg:col-span-5 flex justify-center">
            <div className="relative w-64 sm:w-72 lg:w-full max-w-[340px] aspect-square overflow-hidden rounded-2xl border border-[#D4AF37]/20 bg-[#131A16] shadow-2xl">
              <img
                src={coverArtUrl}
                alt={`${title} cover artwork`}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0D110F]/55 via-transparent to-transparent" />
            </div>
          </div>

          <div className="lg:col-span-7 space-y-6 text-center lg:text-left">
            <p className="text-xs font-medium tracking-widest text-[#D4AF37] uppercase">
              Private Google Drive Edition
            </p>

            <h1 className="font-serif text-3xl sm:text-4xl lg:text-[2.75rem] font-medium leading-[1.15] tracking-tight text-[#F3EFE6] [text-wrap:balance]">
              Your private audiobook, streamed straight from Drive.
            </h1>

            <p className="text-base leading-relaxed text-[#A7A295] max-w-xl mx-auto lg:mx-0">
              Sign in with Google to access your private audiobook folder, stream large audio files via authenticated byte-range requests without downloading 1 GB to browser memory, and read along with your companion PDF transcript.
            </p>

            <div className="flex flex-col sm:flex-row items-center justify-center lg:justify-start gap-4 pt-2">
              <button
                type="button"
                onClick={onSignIn}
                disabled={isSigningIn}
                className="gsi-material-button w-full sm:w-auto"
              >
                <div className="gsi-material-button-content-wrapper">
                  <div className="gsi-material-button-icon">
                    <svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" className="block w-full h-full">
                      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                    </svg>
                  </div>
                  <span className="gsi-material-button-contents">
                    {isSigningIn ? 'Connecting Google Drive…' : 'Sign in with Google'}
                  </span>
                </div>
              </button>
            </div>

            {notice && (
              <div
                role="alert"
                className="rounded-xl border border-[#D4AF37]/30 bg-[#1A231E] px-4 py-3 text-sm text-[#F3EFE6] text-left"
              >
                {notice}
              </div>
            )}

            <div className="pt-4 border-t border-white/8 grid grid-cols-1 sm:grid-cols-3 gap-4 text-left text-xs text-[#A7A295]">
              <div className="flex items-start gap-2.5">
                <Lock className="h-4 w-4 text-[#D4AF37] shrink-0 mt-0.5" />
                <span>Read-only access to your private Drive files without public sharing.</span>
              </div>
              <div className="flex items-start gap-2.5">
                <Headphones className="h-4 w-4 text-[#D4AF37] shrink-0 mt-0.5" />
                <span>206 byte-range audio streaming with local timestamp resume.</span>
              </div>
              <div className="flex items-start gap-2.5">
                <BookOpen className="h-4 w-4 text-[#D4AF37] shrink-0 mt-0.5" />
                <span>PDF chapter extraction &amp; synchronized reading mode.</span>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};
