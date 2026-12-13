'use strict';

/**
 * ECC-CONFIG-CONSULT-001 stage 3: explicit model application.
 *
 * The resolver selects the configured preference exactly; a null model or
 * variant inherits the host value. Stage 3 never executes a fallback - that is
 * stage 4 - so `selected` always equals `requested` and a configured fallback is
 * only recorded. Every record keeps requested/selected/effective separate so a
 * difference stays visible instead of being collapsed into one value.
 */

const { resolveAgentConfig } = require('./resolver');

const AVAILABILITY = Object.freeze({
  INHERITED: 'inherited',
  AVAILABLE: 'available',
  UNAVAILABLE: 'unavailable',
  CATALOGUE_MISSING: 'catalogue-missing',
});

// A running peer cannot be re-modelled: AGY accepts --model only at start, and
// Herdr exposes no mid-session model setter. OpenCode dispatch args are mutable,
// so only OpenCode carries the apply path.
const APPLICATION_MODE = Object.freeze({
  opencode: 'apply',
  'antigravity-cli': 'verification-only',
});

function applicationMode(runtime) {
  return APPLICATION_MODE[runtime] || 'verification-only';
}

/**
 * Whether an explicit preference can be applied (`APPLY`), must be proven
 * (`VERIFIED`), is blocked because it cannot be proven (`BLOCKED`), or is not
 * requested at all (`NOT_REQUIRED`).
 */
function applicationStatus({ runtime, selection, proof } = {}) {
  const requested = selection && selection.requested ? selection.requested : { model: null, variant: null };
  const explicit = (requested.model ?? null) !== null || (requested.variant ?? null) !== null;
  if (!explicit) return 'NOT_REQUIRED';
  if (applicationMode(runtime) === 'apply') return 'APPLY';
  return proof && proof.status === 'VERIFIED' ? 'VERIFIED' : 'BLOCKED';
}

function catalogueFor(runtimeCatalog, runtime) {
  if (!runtimeCatalog || typeof runtimeCatalog !== 'object') return null;
  const entry = runtimeCatalog[runtime];
  return entry && typeof entry === 'object' ? entry : null;
}

function availabilityOf(kind, value, catalogue) {
  if (value === null || value === undefined) return AVAILABILITY.INHERITED;
  const key = kind === 'model' ? 'models' : 'variants';
  const list = catalogue && Array.isArray(catalogue[key]) ? catalogue[key] : null;
  if (!list) return AVAILABILITY.CATALOGUE_MISSING;
  return list.includes(value) ? AVAILABILITY.AVAILABLE : AVAILABILITY.UNAVAILABLE;
}

/** Project one already-resolved role onto requested/selected/effective inputs. */
function selectionFromResolved({ resolved, runtimeCatalog = {} } = {}) {
  if (!resolved || typeof resolved !== 'object') {
    throw new TypeError('selectionFromResolved requires a resolved role');
  }
  const catalogue = catalogueFor(runtimeCatalog, resolved.runtime);
  const requested = Object.freeze({
    model: resolved.model === undefined ? null : resolved.model,
    variant: resolved.variant === undefined ? null : resolved.variant,
  });
  // Stage 3 applies exactly what was requested. A fallback is recorded but
  // never executed here; executing it belongs to stage 4.
  const selected = Object.freeze({ model: requested.model, variant: requested.variant });
  const fallback = resolved.fallback && typeof resolved.fallback === 'object'
    && (resolved.fallback.model !== undefined || resolved.fallback.variant !== undefined)
    ? { model: resolved.fallback.model ?? null, variant: resolved.fallback.variant ?? null }
    : null;
  return {
    role: resolved.role ?? null,
    runtime: resolved.runtime ?? null,
    delegation: resolved.delegation ?? null,
    policy: resolved.modelPolicy ?? 'inherit',
    requested,
    selected,
    inherit: requested.model === null && requested.variant === null,
    availability: {
      model: availabilityOf('model', requested.model, catalogue),
      variant: availabilityOf('variant', requested.variant, catalogue),
    },
    fallback: { configured: fallback !== null, preference: fallback, executed: false },
  };
}

/** Resolve one role through the canonical configuration and select its model. */
function selectRoleModel({ role, currentRuntime, knownRoles, runtimeCatalog, homeDir, projectRoot, env } = {}) {
  const resolved = resolveAgentConfig({ role, currentRuntime, knownRoles, homeDir, projectRoot, env });
  return selectionFromResolved({ resolved, runtimeCatalog });
}

/** The compact OpenCode model reference (`provider/model#variant`) or null for inherit. */
function nativeModelReference(selected) {
  const model = selected && typeof selected.model === 'string' && selected.model.trim() !== ''
    ? selected.model.trim()
    : null;
  const variant = selected && typeof selected.variant === 'string' && selected.variant.trim() !== ''
    ? selected.variant.trim()
    : null;
  if (model === null) return null;
  return variant === null ? model : `${model}#${variant}`;
}

/**
 * Proof that the native child really carries the selection. Two supported
 * sources: the actual child session (model + variant observed at runtime) or
 * the managed projection (the native agent entry already equals the selection
 * and is recorded as ECC-owned). Without one of them the answer is UNVERIFIED.
 */
function verifyNativeApplication({ selection, homeDir, projectRoot, env, childSession } = {}) {
  const selected = (selection && selection.selected) || { model: null, variant: null };
  if (childSession && typeof childSession === 'object') {
    const effective = {
      model: childSession.model === undefined ? null : childSession.model,
      variant: childSession.variant === undefined ? null : childSession.variant,
    };
    // A model is the anchor of every runtime claim: a variant alone, or an
    // empty observation, proves nothing.
    const observedModel = typeof effective.model === 'string' && effective.model.trim() !== ''
      ? effective.model
      : null;
    if (observedModel === null) {
      const reason = effective.variant === null || effective.variant === undefined
        ? 'empty-observation'
        : 'model-missing';
      return { status: 'UNVERIFIED', source: null, proof: null, runtimeVerified: false, effective: null, reason };
    }
    // An inherited selection asserts no model, so any host value is allowed and
    // nothing can be verified against it. A mismatch here would refuse a valid
    // inherit dispatch.
    if ((selected.model ?? null) === null) {
      return {
        status: 'UNVERIFIED',
        source: 'child-session',
        proof: 'runtime',
        runtimeVerified: false,
        effective: { model: observedModel, variant: effective.variant ?? null },
        reason: 'inherit-selection',
      };
    }
    const status = observedModel === selected.model
      && (effective.variant ?? null) === (selected.variant ?? null)
      ? 'VERIFIED'
      : 'MISMATCH';
    return { status, source: 'child-session', proof: 'runtime', runtimeVerified: status === 'VERIFIED', effective: { model: observedModel, variant: effective.variant ?? null } };
  }
  const reference = nativeModelReference(selected);
  if (reference !== null && selection && selection.role) {
    let plan = null;
    try {
      plan = require('./native-projection').planNativeProjection({ homeDir, projectRoot, env });
    } catch {
      plan = null;
    }
    const change = plan && Array.isArray(plan.changes)
      ? plan.changes.find(entry => entry.role === selection.role)
      : null;
    if (change && change.action === 'unchanged' && change.to === reference) {
      // The native config already carries the selection: that is config parity,
      // not proof of the model a running child session actually used.
      return {
        status: 'CONFIG_PARITY',
        source: 'managed-projection',
        proof: 'config-parity',
        runtimeVerified: false,
        effective: { model: selected.model, variant: selected.variant },
      };
    }
    if (change) {
      return { status: 'UNVERIFIED', source: null, proof: null, runtimeVerified: false, effective: null, reason: `projection-${change.action}` };
    }
  }
  return { status: 'UNVERIFIED', source: null, proof: null, runtimeVerified: false, effective: null, reason: 'no-runtime-proof' };
}

/**
 * Validate and prepare one native dispatch. `ok: false` is a refusal; on success
 * `args` is the dispatch payload with the selected model applied explicitly.
 */
function planNativeApplication({
  role,
  args,
  currentRuntime = 'opencode',
  runtimeCatalog = {},
  knownRoles,
  homeDir,
  projectRoot,
  env,
  childSession,
} = {}) {
  const selection = selectRoleModel({
    role,
    currentRuntime,
    knownRoles,
    runtimeCatalog,
    homeDir,
    projectRoot,
    env,
  });
  // A variant is only expressible together with a model in the compact native
  // reference. Silently dropping it would inherit a different effective value.
  if (selection.selected.variant !== null && selection.selected.model === null) {
    return {
      ok: false,
      code: 'ROUTING_VARIANT_WITHOUT_MODEL',
      selection,
      message: `Role "${role}" requests variant "${selection.selected.variant}" without a model. A native dispatch cannot express a variant-only preference; set an explicit model or clear the variant.`,
    };
  }
  const reference = nativeModelReference(selection.selected);
  const supplied = args && typeof args.model === 'string' && args.model.trim() !== ''
    ? args.model.trim()
    : null;
  if (selection.availability.model === AVAILABILITY.UNAVAILABLE) {
    return {
      ok: false,
      code: 'ROUTING_MODEL_UNAVAILABLE',
      selection,
      message: `Role "${role}" requests model "${selection.requested.model}", which the current runtime catalogue does not provide. An explicit model is never silently inherited.`,
    };
  }
  if (selection.availability.variant === AVAILABILITY.UNAVAILABLE) {
    return {
      ok: false,
      code: 'ROUTING_VARIANT_UNAVAILABLE',
      selection,
      message: `Role "${role}" requests variant "${selection.requested.variant}", which the current runtime catalogue does not provide for the selected model.`,
    };
  }
  if (reference !== null && supplied !== null && supplied !== reference) {
    return {
      ok: false,
      code: 'ROUTING_MODEL_MISMATCH',
      selection,
      message: `Role "${role}" dispatch requests model "${supplied}" but the canonical configuration selects "${reference}".`,
    };
  }
  const next = reference === null || supplied !== null
    ? args
    : { ...(args || {}), model: reference };
  const verification = verifyNativeApplication({ selection, homeDir, projectRoot, env, childSession });
  if (verification.status === 'MISMATCH') {
    return {
      ok: false,
      code: 'ROUTING_MODEL_MISMATCH',
      selection,
      verification,
      message: `Role "${role}" runtime child session reports model "${verification.effective.model}" variant "${verification.effective.variant}", but the canonical configuration selects "${reference}".`,
    };
  }
  return { ok: true, code: null, selection, reference, args: next, verification };
}

/** One record that never collapses requested, selected and effective into one value. */
function buildModelRecord({ selection, effective } = {}) {
  const sel = selection || {};
  const requested = sel.requested || { model: null, variant: null };
  const selected = sel.selected || { model: null, variant: null };
  // An effective value is a runtime claim: without a supplied observation it is
  // UNVERIFIED, never a copy of `selected`. An empty observation or an explicit
  // `verified: false` never becomes verified either.
  const proof = effective && typeof effective === 'object' ? effective : null;
  const observedModel = proof ? (proof.model === undefined ? null : proof.model) : null;
  const observedVariant = proof ? (proof.variant === undefined ? null : proof.variant) : null;
  // A verified effective value needs a valid model: a variant alone is not a
  // runtime claim, and an explicit `verified: false` is never overridden.
  const modelValid = typeof observedModel === 'string' && observedModel.trim() !== '';
  const verified = Boolean(proof)
    && proof.verified !== false
    && modelValid;
  const source = verified ? (proof.source || 'runtime') : 'unverified';
  const differs = (a, b) => (a ?? null) !== (b ?? null);
  return {
    role: sel.role ?? null,
    runtime: sel.runtime ?? null,
    policy: sel.policy ?? 'inherit',
    requested,
    selected,
    effective: { model: observedModel, variant: observedVariant, source, verified },
    differences: {
      requestedVsSelected: {
        model: differs(requested.model, selected.model),
        variant: differs(requested.variant, selected.variant),
      },
      selectedVsEffective: verified
        ? {
            model: differs(selected.model, observedModel),
            variant: differs(selected.variant, observedVariant),
          }
        : { model: null, variant: null },
    },
    fallback: sel.fallback || { configured: null, executed: false },
  };
}

module.exports = {
  APPLICATION_MODE,
  AVAILABILITY,
  applicationMode,
  applicationStatus,
  availabilityOf,
  buildModelRecord,
  nativeModelReference,
  planNativeApplication,
  selectRoleModel,
  selectionFromResolved,
  verifyNativeApplication,
};
