import { MongoClient, type Collection, type Document, type MongoClientOptions } from "mongodb";

export class MongodbClient {
    private static _instance: MongodbClient;
    public static get instance() {
        if (!MongodbClient._instance) {
            MongodbClient._instance = new MongodbClient();
        }

        return MongodbClient._instance;
    }

    private _ref: MongoClient | null;
    public get ref() {
        if (!this._ref) {
            throw new Error("Firestore is not initialized or not installed dependencies 'mongodb'");
        }

        return this._ref;
    }

    constructor() {
        this._ref = null;
    }

    public async initialize(url: string, settings?: MongoClientOptions) {
        this._ref = await new MongoClient(url, settings).connect();
    }

    public collection<T extends Document>(path: string): Collection<T> {
        return this.database().collection<T>(path);
    }

    public database(name?: string) {
        return this.ref.db(name);
    }
}
