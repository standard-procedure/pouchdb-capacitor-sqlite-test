// Stands in for upstream's internal `pouchdb-for-coverage` build, which
// tests/integration/utils.js requires. Provides the subset of its
// PouchDB.utils / PouchDB.Errors that the integration tests use, from the
// same 9.0.0 packages pouchdb-browser is built from.
import * as Errors from 'pouchdb-errors';
import generateReplicationId from 'pouchdb-generate-replication-id';
import {
  atob,
  binaryStringToBlobOrBuffer,
  blob,
  btoa,
} from 'pouchdb-binary-utils';
import { rev, uuid } from 'pouchdb-utils';

export const utils = {
  assign: Object.assign,
  atob,
  binaryStringToBlobOrBuffer,
  blob,
  btoa,
  generateReplicationId,
  rev,
  uuid,
};
export { Errors };
export const ajax = undefined;
