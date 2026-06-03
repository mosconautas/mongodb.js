import { IDatabase, UnitOfWork } from "@mosconautas/database";
import { ClientSession, MongoClient } from "mongodb";
import { MongodbTransactionFactory } from "./mongodb.transaction";

export class MongodbUnitOfWork extends UnitOfWork<ClientSession> {
    constructor(database: IDatabase<MongoClient>) {
        super(new MongodbTransactionFactory(database));
    }
}
