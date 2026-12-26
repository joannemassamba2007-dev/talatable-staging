import React, { useState } from 'react';
import {
  Building2,
  CheckCircle2,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { formatXAF } from '../../shared/domain';
import type { RestaurantStatus } from '../../shared/types';
import type { SuperAdminOverviewPayload } from '../../utils/api';
import { RestaurantStatusLabel } from '../ui/Primitives';

interface SuperAdminConsoleProps {
  overview: SuperAdminOverviewPayload | null;
  onChangeStatus: (restaurantId: string, status: RestaurantStatus, reason: string) => Promise<void>;
  onRunIsolationTest: () => Promise<{
    testedActor: string;
    targetRestaurant: string;
    blocked: boolean;
    result: string;
    detail: string;
  } | null>;
  onRunRevokedQrTest?: () => Promise<{
    testedToken: string;
    blocked: boolean;
    result: string;
    detail: string;
  } | null>;
  onOpenRestaurantAdmin: (restaurantId: string) => void;
  onRefresh: () => void;
}

export function SuperAdminConsole({
  overview,
  onChangeStatus,
  onRunIsolationTest,
  onRunRevokedQrTest,
  onOpenRestaurantAdmin,
  onRefresh,
}: SuperAdminConsoleProps) {
  const [statusModal, setStatusModal] = useState<{
    id: string;
    name: string;
    targetStatus: RestaurantStatus;
  } | null>(null);
  const [reason, setReason] = useState('');
  const [isolationResult, setIsolationResult] = useState<{
    testedActor: string;
    targetRestaurant: string;
    blocked: boolean;
    result: string;
    detail: string;
  } | null>(null);
  const [revokedQrResult, setRevokedQrResult] = useState<{
    testedToken: string;
    blocked: boolean;
    result: string;
    detail: string;
  } | null>(null);
  const [testing, setTesting] = useState(false);
  const [testingQr, setTestingQr] = useState(false);

  const handleTest = async () => {
    setTesting(true);
    try {
      const res = await onRunIsolationTest();
      if (res) setIsolationResult(res);
    } finally {
      setTesting(false);
    }
  };

  const handleRevokedQrTest = async () => {
    if (!onRunRevokedQrTest) return;
    setTestingQr(true);
    try {
      const res = await onRunRevokedQrTest();
      if (res) setRevokedQrResult(res);
    } finally {
      setTestingQr(false);
    }
  };

  const confirmStatus = async () => {
    if (!statusModal || !reason.trim()) return;
    await onChangeStatus(statusModal.id, statusModal.targetStatus, reason.trim());
    setStatusModal(null);
    setReason('');
  };

  if (!overview) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center bg-[#F6F6F6] text-sm text-[#6B6B6B]">
        Chargement de la console plateforme…
      </div>
    );
  }

  return (
    <div className="min-h-[calc(100vh-44px)] bg-[#F6F6F6] text-[#111111]">
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-black/8 pb-4">
          <div>
            <p className="text-xs font-medium text-[#6B6B6B]">Super Administration · Supervision multi-restaurants</p>
            <h1 className="mt-1 font-display text-2xl font-extrabold tracking-tight text-[#111111]">
              TalaTable Plateforme
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleTest}
              disabled={testing}
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#F25F18] px-4 text-sm font-semibold text-white transition hover:bg-[#DC4F0F] disabled:opacity-60 whitespace-nowrap"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span>{testing ? 'Test en cours…' : 'Tester isolation inter-tenant'}</span>
            </button>
            {onRunRevokedQrTest && (
              <button
                type="button"
                onClick={handleRevokedQrTest}
                disabled={testingQr}
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-black/15 bg-white px-4 text-sm font-semibold text-[#111111] transition hover:bg-black/[0.04] disabled:opacity-60 whitespace-nowrap"
              >
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                <span>{testingQr ? 'Test QR…' : 'Tester QR révoqué (404)'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onRefresh}
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#111111] px-3.5 text-sm font-semibold text-white whitespace-nowrap"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>Actualiser</span>
            </button>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-5">
          <div className="rounded-2xl bg-white p-4">
            <p className="text-xs text-[#6B6B6B]">Restaurants actifs</p>
            <p className="mt-1 font-display text-2xl font-extrabold tabular-nums text-[#15803D]">
              {overview.counts.active}
            </p>
          </div>
          <div className="rounded-2xl bg-white p-4">
            <p className="text-xs text-[#6B6B6B]">En attente</p>
            <p className="mt-1 font-display text-2xl font-extrabold tabular-nums text-[#B45309]">
              {overview.counts.pending}
            </p>
          </div>
          <div className="rounded-2xl bg-white p-4">
            <p className="text-xs text-[#6B6B6B]">Suspendus</p>
            <p className="mt-1 font-display text-2xl font-extrabold tabular-nums text-[#B91C1C]">
              {overview.counts.suspended}
            </p>
          </div>
          <div className="rounded-2xl bg-white p-4">
            <p className="text-xs text-[#6B6B6B]">Comptes staff</p>
            <p className="mt-1 font-display text-2xl font-extrabold tabular-nums">
              {overview.counts.users}
            </p>
          </div>
          <div className="rounded-2xl bg-white p-4">
            <p className="text-xs text-[#6B6B6B]">Commandes totales</p>
            <p className="mt-1 font-display text-2xl font-extrabold tabular-nums">
              {overview.counts.totalOrders}
            </p>
          </div>
        </div>

        {isolationResult && (
          <div
            className={`mt-5 flex flex-wrap items-start justify-between gap-3 rounded-2xl border p-4 ${
              isolationResult.blocked
                ? 'border-[#15803D]/30 bg-[#ECFDF5] text-[#14532D]'
                : 'border-[#B91C1C]/30 bg-[#FEF2F2] text-[#7F1D1D]'
            }`}
          >
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <div className="text-sm">
                <p className="font-bold">{isolationResult.result}</p>
                <p className="mt-0.5 text-xs opacity-90">
                  Acteur testé : {isolationResult.testedActor} → Cible : {isolationResult.targetRestaurant}. {isolationResult.detail}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsolationResult(null)}
              className="rounded-lg p-1 hover:bg-black/5"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {revokedQrResult && (
          <div
            className={`mt-3 flex flex-wrap items-start justify-between gap-3 rounded-2xl border p-4 ${
              revokedQrResult.blocked
                ? 'border-[#15803D]/30 bg-[#ECFDF5] text-[#14532D]'
                : 'border-[#B91C1C]/30 bg-[#FEF2F2] text-[#7F1D1D]'
            }`}
          >
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <div className="text-sm">
                <p className="font-bold">{revokedQrResult.result}</p>
                <p className="mt-0.5 text-xs opacity-90">
                  Jeton testé : <span className="font-mono">{revokedQrResult.testedToken}</span>. {revokedQrResult.detail}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setRevokedQrResult(null)}
              className="rounded-lg p-1 hover:bg-black/5"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}

        <div className="mt-6 overflow-x-auto rounded-2xl bg-white shadow-[0_2px_10px_rgba(17,17,17,0.03)]">
          <div className="border-b border-black/6 px-5 py-4">
            <h2 className="font-display text-base font-bold">Établissements & Organisations</h2>
            <p className="text-xs text-[#6B6B6B]">
              {overview.organizations.length} organisations · Toute activation ou suspension exige un motif audité.
            </p>
          </div>
          <table className="w-full min-w-[840px] text-left text-sm">
            <thead className="border-b border-black/6 text-xs text-[#6B6B6B]">
              <tr>
                <th className="px-5 py-3.5">Établissement</th>
                <th className="px-4 py-3.5">Organisation</th>
                <th className="px-4 py-3.5">Statut</th>
                <th className="px-4 py-3.5">Préparation</th>
                <th className="px-4 py-3.5 text-right">Tables</th>
                <th className="px-4 py-3.5 text-right">Commandes</th>
                <th className="px-4 py-3.5 text-right">Encaissé</th>
                <th className="px-5 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/5">
              {overview.restaurants.map((r) => (
                <tr key={r.id}>
                  <td className="px-5 py-4">
                    <div className="flex items-center gap-2.5">
                      <Building2 className="h-4 w-4 shrink-0 text-[#6B6B6B]" aria-hidden="true" />
                      <div>
                        <p className="font-semibold text-[#111111]">{r.name}</p>
                        <p className="text-xs text-[#6B6B6B]">{r.city}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-4 text-[#52525B]">{r.organizationName}</td>
                  <td className="px-4 py-4">
                    <RestaurantStatusLabel status={r.status} />
                  </td>
                  <td className="px-4 py-4">
                    {r.readiness ? (
                      <span
                        className={`inline-flex rounded-md px-2 py-0.5 font-mono text-xs font-semibold tabular-nums whitespace-nowrap ${
                          r.readiness.ready
                            ? 'bg-[#ECFDF5] text-[#15803D]'
                            : 'bg-[#FFFBEB] text-[#B45309]'
                        }`}
                      >
                        {r.readiness.score}/{r.readiness.total} · {r.readiness.ready ? 'Prêt' : 'Incomplet'}
                      </span>
                    ) : (
                      <span className="text-xs text-[#8E8E93]">—</span>
                    )}
                  </td>
                  <td className="px-4 py-4 text-right tabular-nums">{r.tablesCount}</td>
                  <td className="px-4 py-4 text-right tabular-nums">{r.ordersCount}</td>
                  <td className="whitespace-nowrap px-4 py-4 text-right font-semibold tabular-nums">
                    {formatXAF(r.collectedXaf)}
                  </td>
                  <td className="whitespace-nowrap px-5 py-4">
                    <div className="flex items-center justify-end gap-2">
                      {r.status !== 'active' && (
                        <button
                          type="button"
                          onClick={() => {
                            setStatusModal({ id: r.id, name: r.name, targetStatus: 'active' });
                            setReason('');
                          }}
                          className="h-8 whitespace-nowrap rounded-lg bg-[#15803D] px-3 text-xs font-semibold text-white"
                        >
                          Activer
                        </button>
                      )}
                      {r.status === 'active' && (
                        <button
                          type="button"
                          onClick={() => {
                            setStatusModal({ id: r.id, name: r.name, targetStatus: 'suspended' });
                            setReason('');
                          }}
                          className="h-8 whitespace-nowrap rounded-lg border border-[#B91C1C]/30 px-3 text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2]"
                        >
                          Suspendre
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenRestaurantAdmin(r.id)}
                        className="h-8 whitespace-nowrap rounded-lg border border-black/10 px-3 text-xs font-semibold text-[#111111] hover:bg-black/[0.04]"
                      >
                        Ouvrir console
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-6 rounded-2xl bg-white p-5">
          <h2 className="font-display text-base font-bold">Journal d’audit plateforme</h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="border-b border-black/6 text-[#6B6B6B]">
                <tr>
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Acteur</th>
                  <th className="py-2 pr-3">Action</th>
                  <th className="py-2">Détails</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5">
                {overview.auditLogs.slice(0, 15).map((log) => (
                  <tr key={log.id}>
                    <td className="py-2.5 pr-3 tabular-nums text-[#6B6B6B] whitespace-nowrap">
                      {new Date(log.createdAt).toLocaleString('fr-FR', {
                        day: '2-digit',
                        month: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="py-2.5 pr-3 font-medium">{log.actor}</td>
                    <td className="py-2.5 pr-3 font-mono text-[#52525B]">{log.action}</td>
                    <td className="py-2.5 text-[#52525B]">{log.details}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {statusModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl">
            <h2 className="font-display text-base font-bold">
              {statusModal.targetStatus === 'active' ? 'Activer' : 'Suspendre'} — {statusModal.name}
            </h2>
            <p className="mt-1 text-xs text-[#6B6B6B]">
              Le motif est obligatoire et sera inscrit dans le journal d’audit immuable.
            </p>
            <input
              type="text"
              placeholder="Motif de la décision…"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="mt-4 h-11 w-full rounded-xl border border-black/10 px-3 text-sm"
            />
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setStatusModal(null)}
                className="h-10 flex-1 rounded-xl border border-black/10 text-sm font-semibold"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={confirmStatus}
                disabled={!reason.trim()}
                className="h-10 flex-1 rounded-xl bg-[#111111] text-sm font-semibold text-white disabled:opacity-40"
              >
                Valider
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
