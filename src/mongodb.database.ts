import { IDatabase } from "@mosconautas/database";
import { Db, MongoClient, type Collection, type Document, type MongoClientOptions } from "mongodb";

export class MongodbDatabase implements IDatabase<MongoClient, string | (MongoClientOptions & { url: string })> {
    private _client: MongoClient | null;
    public get client() {
        if (!this._client) {
            throw new Error("Mongodb is not initialized or not installed dependencies 'mongodb'");
        }

        return this._client;
    }

    constructor() {
        this._client = null;
    }

    public async initialize(urlOrSettings: string | (MongoClientOptions & { url: string })) {
        if (typeof urlOrSettings === "string") {
            this._client = await new MongoClient(urlOrSettings).connect();
        } else {
            this._client = await new MongoClient(urlOrSettings.url, urlOrSettings).connect();
        }
    }

    public collection<T extends Document>(path: string): Collection<T> {
        return this.database().collection<T>(path);
    }

    public database(name?: string): Db {
        return this.client.db(name);
    }
}
