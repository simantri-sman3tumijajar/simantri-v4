import React, { useEffect, useState } from 'react';

interface CbtDynamicMovingWatermarkProps {
  studentName: string;
  nisn: string;
  participantNumber?: string;
  ipAddress?: string;
  studentId: string;
}

export const CbtDynamicMovingWatermark: React.FC<CbtDynamicMovingWatermarkProps> = ({
  studentName,
  nisn,
  participantNumber,
  ipAddress = '182.253.xx.xx',
  studentId,
}) => {
  const [coords, setCoords] = useState({ x: 10, y: 15 });
  const [currentTime, setCurrentTime] = useState<string>('');

  useEffect(() => {
    // Ticking timestamp update
    const updateTime = () => {
      const now = new Date();
      setCurrentTime(
        `${now.toLocaleDateString('id-ID')} ${now.toLocaleTimeString('id-ID', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })}`
      );
    };
    updateTime();
    const timeInterval = setInterval(updateTime, 1000);

    // Dynamic slow drifting movement across the viewport (changes target position smoothly every 4 seconds)
    const moveInterval = setInterval(() => {
      setCoords({
        x: Math.floor(Math.random() * 45) + 5, // 5% to 50%
        y: Math.floor(Math.random() * 60) + 10, // 10% to 70%
      });
    }, 4500);

    return () => {
      clearInterval(timeInterval);
      clearInterval(moveInterval);
    };
  }, []);

  const nomorPeserta = participantNumber || nisn || studentId;
  const watermarkText = `[${studentName} - ${nomorPeserta} - ${ipAddress} - ${currentTime}]`;

  return (
    <div
      className="pointer-events-none fixed inset-0 z-20 overflow-hidden select-none"
      style={{ userSelect: 'none', WebkitUserSelect: 'none' }}
    >
      {/* Dynamic drifting primary watermark */}
      <div
        className="absolute transition-all duration-3000 ease-in-out whitespace-nowrap opacity-18 transform -rotate-12"
        style={{
          top: `${coords.y}%`,
          left: `${coords.x}%`,
          fontFamily: 'monospace',
          fontSize: '11px',
          fontWeight: 700,
          color: '#475569',
          textShadow: '0 0 1px rgba(255,255,255,0.8)',
        }}
      >
        <div className="flex items-center gap-2 px-3 py-1 bg-slate-900/5 rounded-full border border-slate-700/10">
          <span className="w-1.5 h-1.5 rounded-full bg-red-500/60 animate-pulse" />
          <span>{watermarkText}</span>
        </div>
      </div>

      {/* Static diagonal repeating background watermark tiles (very faint, ~8% opacity) */}
      <div className="absolute inset-0 opacity-[0.06] flex flex-col justify-around rotate-[-15deg] scale-125">
        {[1, 2, 3, 4, 5, 6].map((row) => (
          <div key={row} className="flex justify-around text-[10px] font-mono font-semibold tracking-wider text-slate-800">
            <span>{studentName} • {nisn || studentId}</span>
            <span className="hidden sm:inline">• {currentTime} •</span>
            <span>SMAN 3 TUMIJAJAR CBT LOCK</span>
          </div>
        ))}
      </div>
    </div>
  );
};
