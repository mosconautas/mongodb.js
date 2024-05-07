import type { IUnitOfWork } from "@mosconautas/database";
import type { ClientSession, MongoClient } from "mongodb";

export class MongodbUnitOfWork implements IUnitOfWork<ClientSession> {
    private _session?: ClientSession;
    public get transaction() {
        if (!this._session) {
            throw new Error("Unit of work not initialized");
        }

        return this._session;
    }

    public get isInitialized(): boolean {
        return this._session !== undefined && this._session !== null;
    }

    constructor(public readonly _client: MongoClient) {}

    public async initialize(): Promise<void> {
        this._session = this._client.startSession();
    }

    public async commit(): Promise<void> {
        await this.transaction.commitTransaction();
    }

    public async rollback(): Promise<void> {
        await this.transaction.abortTransaction();

        this._session = undefined;
    }
}
