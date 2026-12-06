import * as firestoreSdk from 'firebase/firestore';
import type { DocumentReference, Firestore, Transaction, WriteBatch } from 'firebase/firestore';
import { isLocalStorageMode } from './localMode.ts';
import {
  isLocalConstraint,
  isLocalRef,
  localArrayRemove,
  localArrayUnion,
  localCollection,
  localDeleteDoc,
  localDeleteField,
  localDoc,
  localGetDoc,
  localGetDocs,
  localLimit,
  localOnSnapshot,
  localOrderBy,
  localQuery,
  localRunTransaction,
  localSetDoc,
  localUpdateDoc,
  localWhere,
  localWriteBatch,
  type LocalCollectionRef,
  type LocalDocRef,
  type LocalQuery,
  type LocalQueryConstraint,
  type LocalTransactionContext,
} from './localDocumentDb.ts';

export type { DocumentReference };

export function doc(
  reference: unknown,
  path?: string,
  ...pathSegments: string[]
): DocumentReference {
  const segments = path !== undefined ? [path, ...pathSegments] : pathSegments;
  if (isLocalStorageMode() || isLocalRef(reference)) {
    return localDoc(reference, ...segments) as unknown as DocumentReference;
  }
  return firestoreSdk.doc(reference as Firestore, ...(segments as [string, ...string[]]));
}

export function collection(
  reference: unknown,
  path: string,
  ...pathSegments: string[]
): firestoreSdk.CollectionReference {
  if (isLocalStorageMode() || isLocalRef(reference)) {
    return localCollection(reference, path, ...pathSegments) as unknown as firestoreSdk.CollectionReference;
  }
  return firestoreSdk.collection(reference as Firestore, path, ...pathSegments);
}

export function where(
  fieldPath: string | firestoreSdk.FieldPath,
  opStr: firestoreSdk.WhereFilterOp,
  value: unknown,
): firestoreSdk.QueryConstraint {
  if (isLocalStorageMode()) {
    if (opStr !== '==' && opStr !== 'array-contains') {
      throw new Error(`Unsupported local query operator: ${opStr}`);
    }
    return localWhere(String(fieldPath), opStr, value) as unknown as firestoreSdk.QueryConstraint;
  }
  return firestoreSdk.where(fieldPath, opStr, value);
}

export function orderBy(
  fieldPath: string | firestoreSdk.FieldPath,
  directionStr: firestoreSdk.OrderByDirection = 'asc',
): firestoreSdk.QueryConstraint {
  if (isLocalStorageMode()) {
    return localOrderBy(String(fieldPath), directionStr) as unknown as firestoreSdk.QueryConstraint;
  }
  return firestoreSdk.orderBy(fieldPath, directionStr);
}

export function limit(limitCount: number): firestoreSdk.QueryConstraint {
  if (isLocalStorageMode()) {
    return localLimit(limitCount) as unknown as firestoreSdk.QueryConstraint;
  }
  return firestoreSdk.limit(limitCount);
}

export function query<T = firestoreSdk.DocumentData>(
  target: firestoreSdk.Query<T> | firestoreSdk.CollectionReference<T>,
  ...queryConstraints: firestoreSdk.QueryConstraint[]
): firestoreSdk.Query<T> {
  if (isLocalStorageMode() || isLocalRef(target)) {
    const localConstraints = queryConstraints.filter((c) =>
      isLocalConstraint(c),
    ) as unknown as LocalQueryConstraint[];
    return localQuery(
      target as unknown as LocalCollectionRef | LocalQuery,
      ...localConstraints,
    ) as unknown as firestoreSdk.Query<T>;
  }
  return firestoreSdk.query(target, ...queryConstraints);
}

export function arrayUnion(...elements: unknown[]): firestoreSdk.FieldValue {
  if (isLocalStorageMode()) {
    return localArrayUnion(...elements) as unknown as firestoreSdk.FieldValue;
  }
  return firestoreSdk.arrayUnion(...elements);
}

export function arrayRemove(...elements: unknown[]): firestoreSdk.FieldValue {
  if (isLocalStorageMode()) {
    return localArrayRemove(...elements) as unknown as firestoreSdk.FieldValue;
  }
  return firestoreSdk.arrayRemove(...elements);
}

export function deleteField(): firestoreSdk.FieldValue {
  if (isLocalStorageMode()) {
    return localDeleteField() as unknown as firestoreSdk.FieldValue;
  }
  return firestoreSdk.deleteField();
}

export function getDoc<T = firestoreSdk.DocumentData>(
  reference: firestoreSdk.DocumentReference<T>,
): Promise<firestoreSdk.DocumentSnapshot<T>> {
  if (isLocalStorageMode() || isLocalRef(reference)) {
    return localGetDoc(reference as unknown as LocalDocRef) as unknown as Promise<
      firestoreSdk.DocumentSnapshot<T>
    >;
  }
  return firestoreSdk.getDoc(reference);
}

export function getDocs<T = firestoreSdk.DocumentData>(
  q: firestoreSdk.Query<T>,
): Promise<firestoreSdk.QuerySnapshot<T>> {
  if (isLocalStorageMode() || isLocalRef(q)) {
    return localGetDocs(q as unknown as LocalCollectionRef | LocalQuery) as unknown as Promise<
      firestoreSdk.QuerySnapshot<T>
    >;
  }
  return firestoreSdk.getDocs(q);
}

export function setDoc<T = firestoreSdk.DocumentData>(
  reference: firestoreSdk.DocumentReference<T>,
  data: firestoreSdk.WithFieldValue<T> | Record<string, unknown>,
  options?: firestoreSdk.SetOptions,
): Promise<void> {
  if (isLocalStorageMode() || isLocalRef(reference)) {
    const mergeFlag = Boolean(
      options && typeof options === 'object' && 'merge' in options && options.merge,
    );
    return localSetDoc(
      reference as unknown as LocalDocRef,
      data as Record<string, unknown>,
      mergeFlag ? { merge: true } : undefined,
    );
  }
  if (options) {
    return firestoreSdk.setDoc(
      reference,
      data as firestoreSdk.PartialWithFieldValue<T>,
      options,
    );
  }
  return firestoreSdk.setDoc(reference, data as firestoreSdk.WithFieldValue<T>);
}

export function updateDoc<T extends firestoreSdk.DocumentData = firestoreSdk.DocumentData>(
  reference: firestoreSdk.DocumentReference<T>,
  data: firestoreSdk.UpdateData<T> | Record<string, unknown>,
): Promise<void> {
  if (isLocalStorageMode() || isLocalRef(reference)) {
    return localUpdateDoc(reference as unknown as LocalDocRef, data as Record<string, unknown>);
  }
  return firestoreSdk.updateDoc(
    reference as firestoreSdk.DocumentReference<firestoreSdk.DocumentData>,
    data as firestoreSdk.UpdateData<firestoreSdk.DocumentData>,
  );
}

export function deleteDoc(reference: firestoreSdk.DocumentReference): Promise<void> {
  if (isLocalStorageMode() || isLocalRef(reference)) {
    return localDeleteDoc(reference as unknown as LocalDocRef);
  }
  return firestoreSdk.deleteDoc(reference);
}

export function writeBatch(firestore: Firestore): WriteBatch {
  if (isLocalStorageMode()) {
    return localWriteBatch() as unknown as WriteBatch;
  }
  return firestoreSdk.writeBatch(firestore);
}

export function runTransaction<T>(
  firestore: Firestore,
  updateFunction: (transaction: Transaction) => Promise<T>,
): Promise<T> {
  if (isLocalStorageMode()) {
    return localRunTransaction(
      updateFunction as unknown as (tx: LocalTransactionContext) => Promise<T>,
    );
  }
  return firestoreSdk.runTransaction(firestore, updateFunction);
}

export function onSnapshot<T = firestoreSdk.DocumentData>(
  target: firestoreSdk.Query<T> | firestoreSdk.DocumentReference<T>,
  onNext: (snapshot: firestoreSdk.QuerySnapshot<T>) => void,
  onError?: (error: firestoreSdk.FirestoreError) => void,
): () => void {
  if (isLocalStorageMode() || isLocalRef(target)) {
    return localOnSnapshot(
      target as unknown as LocalDocRef | LocalCollectionRef | LocalQuery,
      onNext as unknown as (snap: unknown) => void,
      onError as unknown as ((err: Error) => void) | undefined,
    );
  }
  return firestoreSdk.onSnapshot(
    target as firestoreSdk.Query<T>,
    onNext,
    onError,
  );
}

// ==========================================
// CLOUD-ONLY HELPERS (PUBLIC & INVITE ROUTES)
// ==========================================

export function cloudDoc(
  firestore: Firestore,
  path: string,
  ...pathSegments: string[]
): DocumentReference {
  return firestoreSdk.doc(firestore, path, ...pathSegments);
}

export function cloudGetDoc<T = firestoreSdk.DocumentData>(
  reference: firestoreSdk.DocumentReference<T>,
): Promise<firestoreSdk.DocumentSnapshot<T>> {
  return firestoreSdk.getDoc(reference);
}

export function cloudUpdateDoc<T extends firestoreSdk.DocumentData = firestoreSdk.DocumentData>(
  reference: firestoreSdk.DocumentReference<T>,
  data: firestoreSdk.UpdateData<T> | Record<string, unknown>,
): Promise<void> {
  return firestoreSdk.updateDoc(
    reference as firestoreSdk.DocumentReference<firestoreSdk.DocumentData>,
    data as firestoreSdk.UpdateData<firestoreSdk.DocumentData>,
  );
}

export function cloudWriteBatch(firestore: Firestore): WriteBatch {
  return firestoreSdk.writeBatch(firestore);
}

export function cloudArrayUnion(...elements: unknown[]): firestoreSdk.FieldValue {
  return firestoreSdk.arrayUnion(...elements);
}
