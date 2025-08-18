import { IMapperWrapper, MapperBase } from "@mosconautas/data";
import { IDatabase, } from "@mosconautas/database";
import { NestedKeyOf } from "@mosconautas/types";
import { Collection, MongoClient } from "mongodb";

export { Collection } from "mongodb";

export abstract class MongodbMapper<T extends { id: string }, S extends { _id: string }>
    extends MapperBase<T, S>
    implements IMapperWrapper<T, S> {
    public async indexes?(collection: Collection<S>): Promise<void>;
    public async initialize(database: IDatabase<MongoClient>): Promise<void> { }

    public wrapIdentifier(identifier: string): string;
    public wrapIdentifier(identifier: NestedKeyOf<T>): string;
    public wrapIdentifier(identifier: NestedKeyOf<T> | string): string {
        return identifier === "id" ? "_id" : super.wrapIdentifier(identifier);
    }

    public unwrapIdentifier(identifier: NestedKeyOf<S>): string {
        return identifier === "_id" ? "id" : super.unwrapIdentifier(identifier);
    }
}
