import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#D4AF37]/35 bg-[#D4AF37]/10 px-3.5 py-2 text-xs font-medium text-[#F3EFE6] transition-colors hover:bg-[#D4AF37]/20 whitespace-nowrap shrink-0"
      >
        <Download className="h-3.5 w-3.5 text-[#D4AF37]" />
        <span>Install App</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-white/15 px-3.5 py-2 text-xs font-medium text-[#F3EFE6] transition-colors hover:bg-white/5 whitespace-nowrap shrink-0"
        >
          <Share className="h-3.5 w-3.5 text-[#D4AF37]" />
          <span>Install</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-4">
            <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#131A16] p-6 text-[#F3EFE6] shadow-2xl">
              <div className="flex items-start justify-between gap-4">
                <h3 className="font-serif text-xl font-medium">Install on iPhone or iPad</h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Close install instructions"
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[#A7A295] hover:bg-white/5 hover:text-[#F3EFE6]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <ol className="mt-4 space-y-3 text-sm leading-relaxed text-[#A7A295]">
                <li>1. Tap the <strong className="text-[#F3EFE6]">Share</strong> button in Safari&apos;s toolbar.</li>
                <li>2. Scroll down and select <strong className="text-[#F3EFE6]">Add to Home Screen</strong>.</li>
                <li>3. Open Auralia from your Home Screen for full-screen playback.</li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-6 w-full min-h-[44px] rounded-xl bg-[#D4AF37] px-4 py-2.5 text-sm font-semibold text-[#0D110F] transition-opacity hover:opacity-90"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
