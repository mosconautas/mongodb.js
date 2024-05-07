import { MapperBase } from "@mosconautas/data";

export abstract class MongodbMapper<Entity extends { id: string }, Schema extends { _id: string }> extends MapperBase<
    Entity,
    Schema
> {
    public wrapIdentifier<K = keyof Schema>(entity: keyof Entity): K {
        return (entity === "id" ? "_id" : super.wrapIdentifier(entity)) as K;
    }

    public unwrapIdentifier<K = keyof Entity>(identifier: keyof Schema): K {
        return (identifier === "_id" ? "id" : super.unwrapIdentifier(identifier)) as K;
    }
}
