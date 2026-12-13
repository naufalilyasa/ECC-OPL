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
  return { ok: true, code: null, selection, reference, args: next };
}

/** One record that never collapses requested, selected and effective into one value. */
function buildModelRecord({ selection, effective } = {}) {
  const sel = selection || {};
  const requested = sel.requested || { model: null, variant: null };
  const selected = sel.selected || { model: null, variant: null };
  const supplied = effective && typeof effective === 'object' ? effective : {};
  const effectiveModel = supplied.model === undefined ? selected.model : supplied.model;
  const effectiveVariant = supplied.variant === undefined ? selected.variant : supplied.variant;
  const source = supplied.source || (selected.model === null ? 'inherited' : 'selected');
  const differs = (a, b) => (a ?? null) !== (b ?? null);
  return {
    role: sel.role ?? null,
    runtime: sel.runtime ?? null,
    policy: sel.policy ?? 'inherit',
    requested,
    selected,
    effective: { model: effectiveModel ?? null, variant: effectiveVariant ?? null, source },
    differences: {
      requestedVsSelected: {
        model: differs(requested.model, selected.model),
        variant: differs(requested.variant, selected.variant),
      },
      selectedVsEffective: {
        model: differs(selected.model, effectiveModel),
        variant: differs(selected.variant, effectiveVariant),
      },
    },
    fallback: sel.fallback || { configured: null, executed: false },
  };
}

module.exports = {
  AVAILABILITY,
  availabilityOf,
  buildModelRecord,
  nativeModelReference,
  planNativeApplication,
  selectRoleModel,
  selectionFromResolved,
};
