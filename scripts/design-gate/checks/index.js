'use strict';

const {
  CHECK_REGISTRY: TABLE_CHECK_REGISTRY,
  KNOWN_CHECKS: KNOWN_TABLE_CHECKS,
  extractTablesFromPage,
} = require('./data-table-checks');

const {
  GENERIC_CHECK_REGISTRY,
  KNOWN_GENERIC_CHECKS,
  extractPageAuditSnapshot,
} = require('./generic-dom-checks');

const ALL_CHECK_REGISTRY = {
  ...TABLE_CHECK_REGISTRY,
  ...GENERIC_CHECK_REGISTRY,
};

const ALL_KNOWN_CHECKS = new Set([
  ...KNOWN_TABLE_CHECKS,
  ...KNOWN_GENERIC_CHECKS,
]);

module.exports = {
  TABLE_CHECK_REGISTRY,
  KNOWN_TABLE_CHECKS,
  GENERIC_CHECK_REGISTRY,
  KNOWN_GENERIC_CHECKS,
  ALL_CHECK_REGISTRY,
  KNOWN_CHECKS: ALL_KNOWN_CHECKS,
  extractTablesFromPage,
  extractPageAuditSnapshot,
};
