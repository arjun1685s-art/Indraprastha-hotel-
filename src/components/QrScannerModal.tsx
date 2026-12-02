import React, { useEffect, useRef, useState } from 'react';
import { Camera, QrCode, X } from 'lucide-react';
import type { RestaurantTable } from '../types.ts';

interface QrScannerModalProps {
  tables: RestaurantTable[];
  onSelectTable: (table: RestaurantTable) => void;
  onClose: () => void;
}

export function QrScannerModal({ tables, onSelectTable, onClose }: QrScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [cameraError, setCameraError] = useState<string>('');
  const [scanning, setScanning] = useState(false);
  const [manualToken, setManualToken] = useState('');

  useEffect(() => {
    let stream: MediaStream | null = null;
    let rafId = 0;
    let cancelled = false;

    async function startCamera() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError('Camera access is not supported in this browser. Choose your table below.');
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          setScanning(true);
        }

        const BarcodeDetectorCtor = (
          window as unknown as {
            BarcodeDetector?: new (opts: { formats: string[] }) => {
              detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue: string }>>;
            };
          }
        ).BarcodeDetector;

        if (!BarcodeDetectorCtor) {
          setCameraError('Live QR auto-detection requires Chrome/Edge/Android WebView. You can still select your table below.');
          return;
        }

        const detector = new BarcodeDetectorCtor({ formats: ['qr_code'] });

        const tick = async () => {
          if (cancelled || !videoRef.current) return;
          try {
            const barcodes = await detector.detect(videoRef.current);
            if (barcodes.length > 0 && barcodes[0].rawValue) {
              const raw = barcodes[0].rawValue.trim();
              let tokenParam = raw;
              try {
                const parsed = new URL(raw);
                tokenParam = parsed.searchParams.get('table') || raw;
              } catch {
                // raw token string
              }
              const matched = tables.find(
                (t) =>
                  t.qr_token.toLowerCase() === tokenParam.toLowerCase() ||
                  t.table_number.toLowerCase() === tokenParam.toLowerCase() ||
                  String(t.id) === tokenParam
              );
              if (matched) {
                onSelectTable(matched);
                onClose();
                return;
              }
            }
          } catch {
            // ignore transient frame read errors
          }
          rafId = window.setTimeout(tick, 350);
        };

        rafId = window.setTimeout(tick, 400);
      } catch {
        setCameraError('Camera permission blocked or unavailable. Select your table below to continue.');
      }
    }

    startCamera();

    return () => {
      cancelled = true;
      window.clearTimeout(rafId);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
    };
  }, [tables, onSelectTable, onClose]);

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = manualToken.trim();
    if (!raw) return;
    let tokenParam = raw;
    try {
      const parsed = new URL(raw);
      tokenParam = parsed.searchParams.get('table') || raw;
    } catch {
      // plain string
    }
    const matched = tables.find(
      (t) =>
        t.qr_token.toLowerCase() === tokenParam.toLowerCase() ||
        t.table_number.toLowerCase() === tokenParam.toLowerCase() ||
        String(t.id) === tokenParam
    );
    if (matched) {
      onSelectTable(matched);
      onClose();
    } else {
      setCameraError('No table matched that QR code. Please select from the table list below.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/70 backdrop-blur-xs p-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl overflow-hidden">
        <div className="px-5 py-4 bg-emerald-950 text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Camera className="w-5 h-5 text-amber-400" />
            <div>
              <h3 className="text-base font-display font-bold">Scan Table QR Code</h3>
              <p className="text-xs text-emerald-200">Point camera at an Indraprastha Hotel table standee</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/10 text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="relative aspect-square max-h-64 w-full mx-auto rounded-xl overflow-hidden bg-stone-900 flex items-center justify-center">
            <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
            {scanning && (
              <div className="absolute inset-8 border-2 border-amber-400/90 rounded-xl pointer-events-none" />
            )}
            {!scanning && !cameraError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-white text-xs gap-2">
                <QrCode className="w-8 h-8 text-amber-400" />
                <span>Starting camera scanner...</span>
              </div>
            )}
          </div>

          {cameraError && (
            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
              {cameraError}
            </p>
          )}

          <form onSubmit={handleManualSubmit} className="flex gap-2">
            <input
              type="text"
              value={manualToken}
              onChange={(e) => setManualToken(e.target.value)}
              placeholder="Or paste table QR code / URL..."
              className="flex-1 px-3 py-2 rounded-lg border border-stone-300 text-xs"
            />
            <button
              type="submit"
              className="px-3.5 py-2 rounded-lg bg-emerald-900 text-white text-xs font-semibold"
            >
              Open
            </button>
          </form>

          <div className="pt-2 border-t border-stone-200">
            <p className="text-xs font-medium text-stone-500 mb-2">Or select your table directly:</p>
            <div className="grid grid-cols-5 gap-1.5">
              {tables.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    onSelectTable(t);
                    onClose();
                  }}
                  className="py-2 px-1 rounded-lg border border-stone-200 hover:bg-emerald-900 hover:text-white text-xs font-semibold transition-colors"
                >
                  {t.table_number.replace('Table ', 'T')}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
