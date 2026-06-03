import { IDatabase, ITransaction, ITransactionFactory } from "@mosconautas/database";
import { ClientSession, MongoClient } from "mongodb";

export class MongodbTransaction implements ITransaction<ClientSession> {
    constructor(public readonly session: ClientSession) {}

    public async commit(): Promise<void> {
        await this.session.commitTransaction();
    }

    public async rollback(): Promise<void> {
        await this.session.abortTransaction();
    }

    public async end(): Promise<void> {
        await this.session.endSession();
    }
}

export class MongodbTransactionFactory implements ITransactionFactory<ClientSession> {
    constructor(private readonly database: IDatabase<MongoClient>) {}

    public async begin(): Promise<ITransaction<ClientSession>> {
        const session = this.database.driver.startSession();

        session.startTransaction();

        return new MongodbTransaction(session);
    }
}
