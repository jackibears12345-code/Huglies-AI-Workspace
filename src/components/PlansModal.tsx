import { useCallback, useEffect, useState } from 'react';
import { Check, CreditCard, ExternalLink, RefreshCw, X } from 'lucide-react';
import { authedFetch } from '../lib/api';
import { getPlanDefinition, PLANS } from '../lib/plans';
import type { PlanTier } from '../types/workspace';

export interface BillingSyncPayload {
  plan: PlanTier;
  credits: number;
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  lastStripeSessionId?: string;
}

interface PlansModalProps {
  currentPlan: PlanTier;
  currentCredits: number;
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  onBillingSynced: (update: BillingSyncPayload) => void;
  onClose: () => void;
}

interface PendingCheckout {
  planName: string;
  sessionId: string;
  url: string;
}

function isSafeHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function PlansModal({
  currentPlan,
  currentCredits,
  stripeCustomerId,
  stripeSubscriptionId,
  onBillingSynced,
  onClose,
}: PlansModalProps) {
  const [stripeConfigured, setStripeConfigured] = useState<boolean | null>(null);
  const [webhookConfigured, setWebhookConfigured] = useState<boolean | null>(null);
  const [loadingPlan, setLoadingPlan] = useState<PlanTier | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [syncingPortal, setSyncingPortal] = useState(false);
  const [openingPortal, setOpeningPortal] = useState(false);
  const [pendingCheckout, setPendingCheckout] = useState<PendingCheckout | null>(null);
  const [portalUrl, setPortalUrl] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  const activeDef = getPlanDefinition(currentPlan);

  useEffect(() => {
    let active = true;
    authedFetch<{ stripeConfigured: boolean; webhookConfigured: boolean }>('/api/billing/status')
      .then((res) => {
        if (!active) return;
        setStripeConfigured(res.stripeConfigured);
        setWebhookConfigured(res.webhookConfigured);
      })
      .catch(() => {
        if (!active) return;
        setStripeConfigured(false);
        setWebhookConfigured(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const verifyCheckoutSession = useCallback(
    async (sessionId: string, silent = false) => {
      setVerifying(true);
      if (!silent) setErrorMsg('');
      try {
        const res = await authedFetch<
          BillingSyncPayload & { ok: boolean; alreadyProcessed?: boolean }
        >('/api/billing/verify-session', {
          method: 'POST',
          body: JSON.stringify({ sessionId }),
        });
        onBillingSynced({
          plan: res.plan,
          credits: res.credits,
          stripeCustomerId: res.stripeCustomerId,
          stripeSubscriptionId: res.stripeSubscriptionId,
          lastStripeSessionId: res.lastStripeSessionId,
        });
        setPendingCheckout(null);
        setStatusMsg(`Stripe subscription active: ${getPlanDefinition(res.plan).name} (${res.credits} credits).`);
      } catch (err) {
        if (!silent) {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : 'Payment not finalized yet. Complete Stripe Checkout and try verifying again.',
          );
        }
      } finally {
        setVerifying(false);
      }
    },
    [onBillingSynced],
  );

  useEffect(() => {
    if (!pendingCheckout) return;
    const onFocus = () => {
      verifyCheckoutSession(pendingCheckout.sessionId, true);
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [pendingCheckout, verifyCheckoutSession]);

  const handleStartCheckout = async (planId: PlanTier, planName: string) => {
    setErrorMsg('');
    setStatusMsg('');
    setPortalUrl(null);
    setLoadingPlan(planId);

    try {
      if (planId === 'free') {
        const res = await authedFetch<{ ok: boolean; plan: PlanTier; credits: number }>(
          '/api/billing/downgrade-free',
          {
            method: 'POST',
            body: JSON.stringify({ stripeSubscriptionId }),
          },
        );
        onBillingSynced({
          plan: res.plan,
          credits: res.credits,
          stripeSubscriptionId: '',
        });
        setPendingCheckout(null);
        setStatusMsg('Switched to the Free plan.');
        return;
      }

      const res = await authedFetch<{ sessionId: string; url: string | null }>(
        '/api/billing/checkout-session',
        {
          method: 'POST',
          body: JSON.stringify({ planId }),
        },
      );
      if (!res.url || !isSafeHttpsUrl(res.url)) {
        throw new Error('Stripe did not return a valid HTTPS Checkout URL.');
      }
      setPendingCheckout({
        planName,
        sessionId: res.sessionId,
        url: res.url,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to start Stripe Checkout.');
    } finally {
      setLoadingPlan(null);
    }
  };

  const handleOpenPortal = async () => {
    setErrorMsg('');
    setStatusMsg('');
    setOpeningPortal(true);
    try {
      const res = await authedFetch<{ url: string }>('/api/billing/portal-session', {
        method: 'POST',
        body: JSON.stringify({ stripeCustomerId }),
      });
      if (!res.url || !isSafeHttpsUrl(res.url)) {
        throw new Error('Stripe did not return a valid Billing Portal URL.');
      }
      setPortalUrl(res.url);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to open Stripe Customer Portal.');
    } finally {
      setOpeningPortal(false);
    }
  };

  const handleSyncSubscription = async () => {
    setErrorMsg('');
    setStatusMsg('');
    setSyncingPortal(true);
    try {
      const res = await authedFetch<
        BillingSyncPayload & { ok: boolean; subscriptionStatus?: string }
      >('/api/billing/sync', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      onBillingSynced({
        plan: res.plan,
        credits: res.credits,
        stripeCustomerId: res.stripeCustomerId,
        stripeSubscriptionId: res.stripeSubscriptionId,
      });
      setStatusMsg(
        `Synced with Stripe (${res.subscriptionStatus || 'active'}): ${getPlanDefinition(res.plan).name} · ${res.credits} credits.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to sync Stripe subscription.');
    } finally {
      setSyncingPortal(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
      <div className="bg-white text-black border border-neutral-300 rounded-2xl max-w-5xl w-full max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-neutral-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-black">Huglies Workspace Plans & Billing</h2>
            <p className="text-xs text-neutral-600 mt-0.5 tabular-nums">
              Current Plan: {activeDef.name} · {currentCredits} / {activeDef.monthlyCredits} credits remaining · Powered by Stripe
            </p>
          </div>
          <div className="flex items-center gap-2">
            {(stripeCustomerId || currentPlan !== 'free') && stripeConfigured !== false && (
              <button
                type="button"
                onClick={handleSyncSubscription}
                disabled={syncingPortal}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-neutral-300 text-black rounded-lg hover:bg-neutral-100 cursor-pointer whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingPortal ? 'animate-spin' : ''}`} />
                {syncingPortal ? 'Syncing...' : 'Sync Subscription'}
              </button>
            )}
            {currentPlan !== 'free' && (
              <button
                type="button"
                onClick={handleOpenPortal}
                disabled={openingPortal}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-neutral-100 border border-neutral-300 text-black rounded-lg hover:bg-neutral-200 cursor-pointer whitespace-nowrap"
              >
                <CreditCard className="w-3.5 h-3.5" />
                {openingPortal ? 'Opening Portal...' : 'Manage Stripe Billing'}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close plans dialog"
              className="p-2 text-neutral-600 hover:text-black rounded-lg hover:bg-neutral-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="overflow-auto p-6 space-y-4">
          {stripeConfigured === false && (
            <div className="p-3.5 rounded-xl bg-neutral-100 border border-neutral-300 text-xs text-neutral-900">
              <span className="font-semibold text-black">Stripe setup needed:</span>{' '}
              Add <code className="font-mono bg-white px-1 py-0.5 border border-neutral-300 rounded">STRIPE_SECRET_KEY</code> (and optionally{' '}
              <code className="font-mono bg-white px-1 py-0.5 border border-neutral-300 rounded">STRIPE_WEBHOOK_SECRET</code>) in environment Secrets to process live Stripe subscriptions.
            </div>
          )}

          {stripeConfigured === true && webhookConfigured === false && (
            <div className="p-3 rounded-xl bg-neutral-100 border border-neutral-300 text-xs text-neutral-800">
              <span className="font-semibold text-black">Stripe Checkout is active.</span>{' '}
              Add <code className="font-mono bg-white px-1 py-0.5 border border-neutral-300 rounded">STRIPE_WEBHOOK_SECRET</code> in environment Secrets to receive automatic webhook renewals and portal updates.
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-neutral-950 text-white text-xs">
              {errorMsg}
            </div>
          )}

          {statusMsg && (
            <div className="p-3 rounded-xl bg-neutral-100 border border-black text-black text-xs font-medium">
              {statusMsg}
            </div>
          )}

          {pendingCheckout && (
            <div className="p-4 rounded-xl bg-black text-white border border-neutral-800 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="text-xs font-semibold">
                  Stripe Checkout Ready · {pendingCheckout.planName} Plan
                </div>
                <div className="text-[11px] text-neutral-400">
                  Complete payment securely on Stripe Checkout, then click Verify Payment if this dialog does not update automatically.
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={pendingCheckout.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 whitespace-nowrap"
                >
                  Open Stripe Checkout
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
                <button
                  type="button"
                  onClick={() => verifyCheckoutSession(pendingCheckout.sessionId)}
                  disabled={verifying}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-neutral-900 border border-neutral-700 text-white rounded-lg hover:bg-neutral-800 cursor-pointer whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${verifying ? 'animate-spin' : ''}`} />
                  {verifying ? 'Verifying...' : 'Verify Payment'}
                </button>
              </div>
            </div>
          )}

          {portalUrl && (
            <div className="p-4 rounded-xl bg-neutral-100 border border-neutral-300 flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-black">
                Stripe Customer Portal session ready to manage cards, invoices, or cancellation.
              </span>
              <a
                href={portalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-black text-white rounded-lg hover:bg-neutral-800 whitespace-nowrap"
              >
                Open Stripe Portal
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          )}

          <div className="border border-neutral-200 rounded-xl overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-neutral-950 text-white">
                  <th className="py-3 px-4 font-semibold">Plan</th>
                  <th className="py-3 px-4 font-semibold">Price</th>
                  <th className="py-3 px-4 font-semibold">Monthly Credits</th>
                  <th className="py-3 px-4 font-semibold">Standard Workspace (Docs, Sheets, Slides)</th>
                  <th className="py-3 px-4 font-semibold">Developer Workspace (Code IDE & Prompt Builder)</th>
                  <th className="py-3 px-4 font-semibold text-right">Billing Action</th>
                </tr>
              </thead>
              <tbody>
                {PLANS.map((plan) => {
                  const isCurrent = plan.id === currentPlan;
                  const isBusy = loadingPlan === plan.id;
                  return (
                    <tr
                      key={plan.id}
                      className={`border-t border-neutral-200 ${
                        isCurrent ? 'bg-neutral-100' : 'bg-white hover:bg-neutral-50'
                      }`}
                    >
                      <td className="py-3.5 px-4 font-semibold text-black whitespace-nowrap">
                        {plan.name}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-black whitespace-nowrap tabular-nums">
                        {plan.priceLabel}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-black whitespace-nowrap tabular-nums">
                        {plan.monthlyCredits.toLocaleString()}
                      </td>
                      <td className="py-3.5 px-4 text-neutral-700 leading-relaxed">
                        {plan.standardWorkspaceSummary}
                      </td>
                      <td className="py-3.5 px-4 text-neutral-700 leading-relaxed">
                        {plan.developerWorkspaceSummary}
                        <div className="mt-1 text-[11px] font-mono text-neutral-500 tabular-nums">
                          {plan.maxCycleSec}s cycle · {plan.maxRecords.toLocaleString()} records · {plan.allowsZip ? 'ZIP' : 'No ZIP'} · {plan.allowsSecrets ? 'Secrets & Publish' : 'No Secrets/Publish'}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        {isCurrent ? (
                          <span className="inline-flex items-center gap-1 px-3 py-1.5 text-[11px] font-semibold bg-neutral-200 text-black rounded-md">
                            <Check className="w-3 h-3" />
                            Active Plan
                          </span>
                        ) : plan.id === 'free' ? (
                          <button
                            type="button"
                            onClick={() => handleStartCheckout('free', plan.name)}
                            disabled={loadingPlan !== null}
                            className="px-3 py-1.5 text-[11px] font-semibold bg-neutral-200 text-black rounded-md hover:bg-neutral-300 disabled:opacity-50 cursor-pointer"
                          >
                            {isBusy ? 'Switching...' : 'Downgrade to Free'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleStartCheckout(plan.id, plan.name)}
                            disabled={loadingPlan !== null}
                            className="px-3 py-1.5 text-[11px] font-semibold bg-black text-white rounded-md hover:bg-neutral-800 disabled:opacity-50 cursor-pointer"
                          >
                            {isBusy ? 'Creating Checkout...' : `Subscribe · ${plan.priceLabel}`}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
