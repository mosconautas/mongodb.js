import {
    ComparisonOperator,
    Context,
    IDatabase,
    MatchKeysAndValues,
    Page,
    RepositoryBase,
    TransactionContext,
    Where,
    type Filter,
    type FilterMany,
    type FilterPage,
    type IReadRepository,
    type IWriteRepository,
    type Predicate,
} from "@mosconautas/database";
import { DomainException } from "@mosconautas/error";
import { NestedKeyOf } from "@mosconautas/types";
import {
    ClientSession,
    Collection,
    MongoClient,
    MongoServerError,
    SortDirection,
    type Filter as MongoFilter,
} from "mongodb";
import { MongodbMapper } from "./mongodb.mapper";

export class MongodbRepository<TEntity extends { id: object }, TSchema extends { _id: string }>
    extends RepositoryBase<TEntity, TSchema>
    implements IReadRepository<TEntity>, IWriteRepository<TEntity>
{
    protected get session() {
        return TransactionContext.get<ClientSession>("mongodb")?.session ?? undefined;
    }

    constructor(
        protected readonly _db: IDatabase<MongoClient>,
        protected readonly _mapper: MongodbMapper<TEntity, TSchema>,
        protected readonly _collection: Collection<any>,
    ) {
        super(_mapper);

        if (!(this.mapper instanceof MongodbMapper)) {
            throw new Error("Mapper must be an instance of MongodbMapper");
        }

        _mapper.initialize(_db).then(() => _mapper.indexes?.(_collection));
    }

    public async find(filter?: FilterMany<TEntity>): Promise<TEntity[]> {
        const pageSize = super._resolvePageSize(filter);
        const cursor = this._collection.find(this._convertPredicateToFilter(filter?.where ?? []));

        if (filter?.orderBy) {
            for (const [key, direction] of filter.orderBy) {
                cursor.sort({
                    [this.mapper.wrapIdentifier(key)]: direction === "desc" ? -1 : 1,
                });
            }
        }

        return await cursor
            .limit(pageSize)
            .toArray()
            .then((docs) => Promise.all(docs.map((doc) => this._toEntity(doc))));
    }

    public async findById(id: string | number): Promise<TEntity | null>;
    public async findById(ids: Array<string | number>): Promise<TEntity[]>;
    public async findById(ids: string | number | Array<string | number>): Promise<TEntity | null | TEntity[]> {
        if (Array.isArray(ids)) {
            return await this.find({ where: [Where.in("id" as any, ids)] });
        }

        return await this.findOne({ where: [Where.equals("id" as any, ids)] });
    }

    public async findOne(filter: Filter<TEntity>): Promise<TEntity | null> {
        return await this._collection.findOne(this._convertPredicateToFilter(filter.where)).then((document) => {
            if (!document) {
                return null;
            }

            return this._toEntity(document);
        });
    }

    public async paginate(filters?: FilterPage<TEntity>): Promise<Page<TEntity>> {
        const page = filters?.page;
        const pageSize = this._resolvePageSize(filters);
        const direction = filters?.direction ?? "next";

        const filter: MongoFilter<any> = this._convertPredicateToFilter(filters?.where);

        const sort: Record<string, SortDirection> = {};
        if (filters?.orderBy) {
            for (const [key, direction] of filters.orderBy) {
                sort[this.mapper.wrapIdentifier(key)] = direction === "desc" ? -1 : 1;
            }
        }

        if (typeof page !== "number") {
            if (filters?.pageToken) {
                if (direction === "back") {
                    filter["_id"] = { $lt: filters.pageToken };
                    sort["_id"] = -1;
                } else {
                    filter["_id"] = { $gt: filters.pageToken };
                    sort["_id"] = 1;
                }
            } else {
                sort["_id"] = direction === "back" ? -1 : 1;
            }
        }

        const cursor = this._collection.find(filter).sort(sort);

        if (typeof page === "number") {
            cursor.skip(page * pageSize);
        }

        const docs = await cursor.limit(pageSize + 1).toArray();

        const hasMore = docs.length > pageSize;
        if (hasMore) {
            docs.splice(-1, 1);
        }

        if (typeof page !== "number" && direction === "back") {
            docs.reverse();
        }

        const items = await Promise.all(
            docs.map((doc) => {
                return this._toEntity(doc);
            }),
        );

        const prevPageToken = items.length > 0 ? String(items[0].id) : null;
        const nextPageToken = items.length > 0 ? String(items[items.length - 1].id) : null;

        return new Page<TEntity>({
            data: items,
            pageSize: pageSize,
            pageToken: filters?.pageToken ?? null,
            nextPageToken:
                hasMore && direction === "next" ? nextPageToken : direction === "back" ? filters?.pageToken : null,
            prevPageToken:
                hasMore && direction === "back"
                    ? prevPageToken
                    : direction === "next" && filters?.pageToken
                      ? filters.pageToken
                      : null,
        });
    }

    public async count(filter?: Filter<TEntity> | undefined): Promise<number> {
        return await this._collection.countDocuments(this._convertPredicateToFilter(filter?.where));
    }

    public async insert(entity: TEntity, context?: any): Promise<TEntity>;
    public async insert(entities: TEntity[], context?: any): Promise<TEntity[]>;
    public async insert(entityOrList: TEntity | TEntity[], context?: any): Promise<TEntity | TEntity[]> {
        if (Array.isArray(entityOrList)) {
            const schemas = await Promise.all(
                entityOrList.map(async (entity) => this._toJSON(entity, Object.assign({ isCreate: true }, context))),
            );

            return await this._collection
                .insertMany(schemas, { session: this.session })
                .then(() => entityOrList)
                .catch((error) => {
                    if (error instanceof MongoServerError) {
                        switch (error.code) {
                            case 11000:
                                throw new DomainException("mongodb/duplicate", error.message);
                        }
                    }

                    throw error;
                });
        }

        const schema = await this._toJSON(entityOrList, context);

        return await this._collection
            .insertOne(schema, { session: this.session })
            .then(() => entityOrList)
            .catch((error) => {
                if (error instanceof MongoServerError) {
                    switch (error.code) {
                        case 11000:
                            throw new DomainException("mongodb/duplicate", error.message);
                    }
                }

                throw error;
            });
    }

    public async update(entity: TEntity, context?: Context): Promise<TEntity>;
    public async update(entities: TEntity[], context?: Context): Promise<TEntity[]>;
    public async update(entityOrList: TEntity | TEntity[], context?: Context): Promise<TEntity | TEntity[]> {
        if (Array.isArray(entityOrList)) {
            return await Promise.all(
                entityOrList.map(async (entity) => {
                    const schema = await this._toJSON(entity, context);

                    return this._collection
                        .updateOne({ _id: entity.id.toString() }, { $set: schema }, { session: this.session })
                        .then(() => entity);
                }),
            );
        }

        const schema = await this._toJSON(entityOrList, context);

        return await this._collection
            .updateOne({ _id: entityOrList.id.toString() }, { $set: schema }, { session: this.session })
            .then(() => entityOrList);
    }

    public async set(
        predicate: Predicate<TEntity>,
        schema: MatchKeysAndValues<TEntity>,
        context?: any,
    ): Promise<{ updated: boolean; total: number }> {
        const filter = this._convertPredicateToFilter(predicate);

        const mapper = (schema: MatchKeysAndValues<TEntity>) => {
            const mapped: Record<string, any> = {};
            for (const k in schema) {
                mapped[this.mapper.wrapIdentifier(k)] = schema[k as NestedKeyOf<TEntity>];
            }

            return mapped;
        };

        return await this._collection
            .updateMany(filter, { $set: mapper(schema) }, { session: this.session })
            .then((result) => ({
                updated: result.modifiedCount > 0,
                total: result.modifiedCount,
            }));
    }

    public async upsert(entity: TEntity, context?: any): Promise<TEntity>;
    public async upsert(entities: TEntity[], context?: any): Promise<TEntity[]>;
    public async upsert(entityOrList: TEntity | TEntity[], context?: any): Promise<TEntity | TEntity[]> {
        if (Array.isArray(entityOrList)) {
            return await Promise.all(
                entityOrList.map(async (entity) => {
                    const schema = await this._toJSON(entity, context);

                    return this._collection
                        .updateOne(
                            { _id: entity.id.toString() },
                            { $set: schema },
                            { upsert: true, session: this.session },
                        )
                        .then(() => entity);
                }),
            );
        }

        const schema = await this._toJSON(entityOrList, context);

        return await this._collection
            .updateOne({ _id: entityOrList.id.toString() }, { $set: schema }, { upsert: true, session: this.session })
            .then(() => entityOrList);
    }

    public async delete(predicate: Predicate<TEntity>): Promise<{ total: number }> {
        const filter = this._convertPredicateToFilter(predicate);

        return await this._collection
            .deleteMany(filter, { session: this.session })
            .then((result) => ({ total: result.deletedCount }));
    }

    public async deleteById(id: string | number): Promise<boolean>;
    public async deleteById(ids: Array<string | number>): Promise<boolean[]>;
    public async deleteById(ids: string | number | Array<string | number>): Promise<boolean | boolean[]> {
        if (Array.isArray(ids)) {
            return await this._collection
                .deleteMany({ _id: { $in: ids } }, { session: this.session })
                .then((result) => ids.map(() => result.deletedCount === 1));
        }

        return await this._collection
            .deleteOne({ _id: ids }, { session: this.session })
            .then((result) => result.deletedCount === 1);
    }

    public _convertPredicateToFilter(predicate?: Predicate<TEntity>): MongoFilter<any> {
        if (!predicate || predicate.length === 0) {
            return {};
        }

        if (predicate.length === 1) {
            return this._convertWhereToFilter(predicate[0]);
        }

        return { $and: predicate.map((where) => this._convertWhereToFilter(where)) };
    }

    protected _convertWhereToFilter(where: Where<TEntity>): MongoFilter<any> {
        if ("conditions" in where) {
            const filters = where.conditions.map((condition) => this._convertWhereToFilter(condition));

            return where.operator === "or" ? { $or: filters } : { $and: filters };
        }

        return this._convertConditionToWhere(where.field, where.operator, where.value);
    }

    protected _convertConditionToWhere(key: string, condition: ComparisonOperator, value: any): MongoFilter<any> {
        switch (condition) {
            case "=":
            case "==":
                return { [this.mapper.wrapIdentifier(key)]: { $eq: value } };
            case "!=":
                return { [this.mapper.wrapIdentifier(key)]: { $ne: value } };
            case "<":
                return { [this.mapper.wrapIdentifier(key)]: { $lt: value } };
            case "<=":
                return { [this.mapper.wrapIdentifier(key)]: { $lte: value } };
            case ">":
                return { [this.mapper.wrapIdentifier(key)]: { $gt: value } };
            case ">=":
                return { [this.mapper.wrapIdentifier(key)]: { $gte: value } };
            case "in":
                return { [this.mapper.wrapIdentifier(key)]: { $in: value } };
            case "contains":
                return {
                    [this.mapper.wrapIdentifier(key)]: { $elemMatch: { $eq: value } },
                };
            case "intersects":
                return {
                    [this.mapper.wrapIdentifier(key)]: { $elemMatch: { $in: value } },
                };
            case "between":
                return {
                    [this.mapper.wrapIdentifier(key)]: { $gte: value[0], $lte: value[1] },
                };
            case "is-null":
                return { [this.mapper.wrapIdentifier(key)]: { $eq: null } };
            case "match":
                return {
                    [this.mapper.wrapIdentifier(key)]: {
                        $regex: new RegExp(`.*${value}.*`, "i"),
                    },
                };
            default:
                throw new Error(`Operation '${condition}' not supported`);
        }
    }
}
