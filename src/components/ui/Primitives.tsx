import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  CheckCircle2,
  ChefHat,
  Clock,
  Flame,
  UtensilsCrossed,
  XCircle,
} from 'lucide-react';
import type { KitchenTicketStatus, OrderStatus, RestaurantStatus, WaiterRequestStatus } from '../../shared/types';

export function DishImage({
  src,
  alt,
  className = '',
}: {
  src?: string;
  alt: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-[#F3F2F0] via-[#EAE7E1] to-[#E3DED6] text-[#6B6B6B] ${className}`}
        role="img"
        aria-label={alt}
      >
        <UtensilsCrossed className="h-7 w-7 opacity-45" aria-hidden="true" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

const ORDER_META: Record<
  OrderStatus,
  { label: string; tone: string; Icon: React.ComponentType<{ className?: string }> }
> = {
  submitted: { label: 'Reçue', tone: 'text-[#52525B] bg-[#F4F4F5]', Icon: Clock },
  pending_validation: { label: 'En attente de validation', tone: 'text-[#B45309] bg-[#FFFBEB]', Icon: Clock },
  accepted: { label: 'Acceptée', tone: 'text-[#1D4ED8] bg-[#EFF6FF]', Icon: CheckCircle2 },
  in_preparation: { label: 'En préparation', tone: 'text-[#C2410C] bg-[#FFF1EB]', Icon: Flame },
  partially_ready: { label: 'Partiellement prête', tone: 'text-[#B45309] bg-[#FFFBEB]', Icon: ChefHat },
  ready: { label: 'Prête à servir', tone: 'text-[#15803D] bg-[#ECFDF5]', Icon: CheckCircle2 },
  in_service: { label: 'En service', tone: 'text-[#15803D] bg-[#ECFDF5]', Icon: UtensilsCrossed },
  served: { label: 'Servie', tone: 'text-[#15803D] bg-[#ECFDF5]', Icon: CheckCircle2 },
  refused: { label: 'Refusée', tone: 'text-[#B91C1C] bg-[#FEF2F2]', Icon: XCircle },
  cancelled: { label: 'Annulée', tone: 'text-[#B91C1C] bg-[#FEF2F2]', Icon: XCircle },
};

export function OrderStatusLabel({ status }: { status: OrderStatus }) {
  const meta = ORDER_META[status] ?? ORDER_META.submitted;
  const Icon = meta.Icon;
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold whitespace-nowrap shrink-0 ${meta.tone}`}>
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      <span>{meta.label}</span>
    </span>
  );
}

const TICKET_META: Record<KitchenTicketStatus, { label: string; tone: string }> = {
  pending: { label: 'À accepter', tone: 'text-[#B45309] bg-[#FFFBEB]' },
  accepted: { label: 'Accepté', tone: 'text-[#1D4ED8] bg-[#EFF6FF]' },
  in_preparation: { label: 'En préparation', tone: 'text-[#C2410C] bg-[#FFF1EB]' },
  ready: { label: 'Prêt', tone: 'text-[#15803D] bg-[#ECFDF5]' },
  served: { label: 'Servi', tone: 'text-[#52525B] bg-[#F4F4F5]' },
  cancelled: { label: 'Annulé', tone: 'text-[#B91C1C] bg-[#FEF2F2]' },
};

export function TicketStatusLabel({ status }: { status: KitchenTicketStatus }) {
  const meta = TICKET_META[status];
  return (
    <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${meta.tone}`}>
      {meta.label}
    </span>
  );
}

export function RequestStatusLabel({ status }: { status: WaiterRequestStatus }) {
  const map: Record<WaiterRequestStatus, { label: string; tone: string }> = {
    new: { label: 'Nouvelle', tone: 'text-[#C2410C] bg-[#FFF1EB]' },
    in_progress: { label: 'Prise en charge', tone: 'text-[#1D4ED8] bg-[#EFF6FF]' },
    completed: { label: 'Terminée', tone: 'text-[#15803D] bg-[#ECFDF5]' },
    impossible: { label: 'Impossible', tone: 'text-[#B91C1C] bg-[#FEF2F2]' },
  };
  const m = map[status];
  return (
    <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${m.tone}`}>
      {m.label}
    </span>
  );
}

export function RestaurantStatusLabel({ status }: { status: RestaurantStatus }) {
  const map: Record<RestaurantStatus, { label: string; tone: string; Icon: React.ComponentType<{ className?: string }> }> = {
    active: { label: 'Actif', tone: 'text-[#15803D] bg-[#ECFDF5]', Icon: CheckCircle2 },
    pending: { label: 'En attente', tone: 'text-[#B45309] bg-[#FFFBEB]', Icon: Clock },
    suspended: { label: 'Suspendu', tone: 'text-[#B91C1C] bg-[#FEF2F2]', Icon: AlertTriangle },
    closed: { label: 'Fermé', tone: 'text-[#52525B] bg-[#F4F4F5]', Icon: XCircle },
  };
  const m = map[status];
  const Icon = m.Icon;
  return (
    <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${m.tone}`}>
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      <span>{m.label}</span>
    </span>
  );
}

export function QRCodeDisplay({
  value,
  size = 164,
  label,
}: {
  value: string;
  size?: number;
  label?: string;
}) {
  const [dataUrl, setDataUrl] = useState<string>('');

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(value, {
      width: size * 2,
      margin: 2,
      color: { dark: '#111111', light: '#FFFFFF' },
      errorCorrectionLevel: 'M',
    })
      .then((url) => {
        if (!cancelled) setDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [value, size]);

  if (!dataUrl) {
    return (
      <div
        style={{ width: size, height: size }}
        className="flex items-center justify-center rounded-xl bg-[#F4F4F5] text-xs text-[#6B6B6B]"
      >
        QR…
      </div>
    );
  }

  return (
    <img
      src={dataUrl}
      width={size}
      height={size}
      alt={label ?? 'QR Code de table'}
      className="rounded-xl bg-white"
    />
  );
}

export function ToastBanner({
  toast,
  onDismiss,
}: {
  toast: { type: 'success' | 'error' | 'info'; text: string } | null;
  onDismiss: () => void;
}) {
  if (!toast) return null;
  const styles =
    toast.type === 'error'
      ? 'bg-[#111111] text-white border-[#B91C1C]'
      : toast.type === 'success'
      ? 'bg-[#111111] text-white border-[#15803D]'
      : 'bg-[#111111] text-white border-[#F25F18]';
  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed bottom-24 left-1/2 z-[80] flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-sm font-medium shadow-xl transition-all sm:bottom-6 sm:left-auto sm:right-6 sm:translate-x-0 ${styles}`}
    >
      <span className="leading-snug">{toast.text}</span>
      <button
        type="button"
        onClick={onDismiss}
        className="shrink-0 rounded-lg px-2 py-1 text-xs text-white/75 hover:bg-white/10 hover:text-white"
      >
        Fermer
      </button>
    </div>
  );
}
