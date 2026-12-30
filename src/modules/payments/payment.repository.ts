import type { ClientSession, Collection, Filter } from "mongodb";

import { getDatabase } from "../../config/database.js";
import { isValidObjectId } from "../../utils/object-id.js";

import type {
  PaymentDocument,
  PaymentRecordStatus,
  PaymentView,
} from "./payment.types.js";

const getCollection = (): Collection<PaymentDocument> =>
  getDatabase().collection<PaymentDocument>("payments");

export const toPaymentView = (doc: PaymentDocument): PaymentView => ({
  id: doc._id,
  transactionId: doc.transactionId,
  orderId: doc.orderId,
  orderNumber: doc.orderNumber,
  customerId: doc.customerId,
  amount: doc.amount.toString(),
  currency: doc.currency,
  paymentMethod: doc.paymentMethod,
  status: doc.status,
  gatewayResponseRef: doc.gatewayResponseRef,
  cardType: doc.cardType,
  failureReason: doc.failureReason,
  validatedAt: doc.validatedAt,
  paidAt: doc.paidAt,
  createdAt: doc.createdAt,
  updatedAt: doc.updatedAt,
});

export interface TransitionPaymentPatch {
  gatewayResponseRef?: string | null;
  valId?: string | null;
  bankTranId?: string | null;
  cardType?: string | null;
  failureReason?: string | null;
  duplicateConflict?: boolean;
  conflictingTransactionId?: string | null;
  validatedAt?: Date | null;
  paidAt?: Date | null;
}

export class PaymentRepository {
  async createPayment(
    payment: PaymentDocument,
    session?: ClientSession
  ): Promise<PaymentDocument> {
    await getCollection().insertOne(payment, {
      ...(session !== undefined && { session }),
    });
    return payment;
  }

  async findByTransactionId(
    transactionId: string,
    session?: ClientSession
  ): Promise<PaymentDocument | null> {
    const trimmed = transactionId.trim();
    if (!trimmed) {
      return null;
    }

    return getCollection().findOne(
      { transactionId: trimmed } as Filter<PaymentDocument>,
      { ...(session !== undefined && { session }) }
    );
  }

  async findAllByOrderId(orderId: string): Promise<PaymentDocument[]> {
    if (!isValidObjectId(orderId)) {
      return [];
    }

    return getCollection()
      .find({ orderId } as Filter<PaymentDocument>)
      .sort({ createdAt: -1 })
      .toArray();
  }

  async updateSessionMetadata(
    transactionId: string,
    sessionKey: string | null,
    gatewayResponseRef: string | null
  ): Promise<PaymentDocument | null> {
    return getCollection().findOneAndUpdate(
      { transactionId: transactionId.trim() } as Filter<PaymentDocument>,
      {
        $set: {
          gatewaySessionKey: sessionKey,
          gatewayResponseRef,
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after" }
    );
  }

  /**
   * Atomically transitions a payment record only if its current status is in
   * `allowedFromStatuses`. Prevents duplicate callbacks or out-of-order
   * failure/cancel requests from overwriting a verified `paid` payment.
   */
  async transitionStatus(
    transactionId: string,
    allowedFromStatuses: ReadonlyArray<PaymentRecordStatus>,
    nextStatus: PaymentRecordStatus,
    patch: TransitionPaymentPatch = {},
    session?: ClientSession
  ): Promise<PaymentDocument | null> {
    const $set: Partial<PaymentDocument> = {
      status: nextStatus,
      updatedAt: new Date(),
      ...(patch.gatewayResponseRef !== undefined && {
        gatewayResponseRef: patch.gatewayResponseRef,
      }),
      ...(patch.valId !== undefined && { valId: patch.valId }),
      ...(patch.bankTranId !== undefined && { bankTranId: patch.bankTranId }),
      ...(patch.cardType !== undefined && { cardType: patch.cardType }),
      ...(patch.failureReason !== undefined && {
        failureReason: patch.failureReason,
      }),
      ...(patch.duplicateConflict !== undefined && {
        duplicateConflict: patch.duplicateConflict,
      }),
      ...(patch.conflictingTransactionId !== undefined && {
        conflictingTransactionId: patch.conflictingTransactionId,
      }),
      ...(patch.validatedAt !== undefined && {
        validatedAt: patch.validatedAt,
      }),
      ...(patch.paidAt !== undefined && { paidAt: patch.paidAt }),
    };

    return getCollection().findOneAndUpdate(
      {
        transactionId: transactionId.trim(),
        status: { $in: [...allowedFromStatuses] },
      } as Filter<PaymentDocument>,
      {
        $set,
        $inc: { callbackCount: 1 },
      },
      {
        returnDocument: "after",
        ...(session !== undefined && { session }),
      }
    );
  }

  async incrementCallbackCount(transactionId: string): Promise<void> {
    await getCollection().updateOne(
      { transactionId: transactionId.trim() } as Filter<PaymentDocument>,
      {
        $inc: { callbackCount: 1 },
        $set: { updatedAt: new Date() },
      }
    );
  }
}

export const paymentRepository = new PaymentRepository();
