import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';

interface QRCodeBoxProps {
  value: string;
  size?: number;
  className?: string;
}

export const QRCodeBox: React.FC<QRCodeBoxProps> = ({ value, size = 112, className = '' }) => {
  const [dataUrl, setDataUrl] = useState<string>('');

  useEffect(() => {
    if (!value) return;
    QRCode.toDataURL(value, {
      width: size * 2,
      margin: 1,
      color: {
        dark: '#0F172A',
        light: '#FFFFFF',
      },
    })
      .then(setDataUrl)
      .catch(() => setDataUrl(''));
  }, [value, size]);

  if (!dataUrl) {
    return (
      <div
        style={{ width: size, height: size }}
        className={`rounded-lg bg-[#F1F4F6] border border-[#E2E8F0] ${className}`}
      />
    );
  }

  return (
    <img
      src={dataUrl}
      alt="رمز التحقق QR"
      width={size}
      height={size}
      className={`rounded-lg border border-[#E2E8F0] bg-white p-1 ${className}`}
    />
  );
};
