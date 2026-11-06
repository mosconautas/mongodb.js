import { INamingConverter } from "@mosconautas/text";
import { MongodbMapper } from "../src/mongodb.mapper";
import { MongodbRepository } from "../src/mongodb.repository";

const identityNamingConverter: INamingConverter = {
    convert: (key: string) => key,
};

class StubMapper extends MongodbMapper<{ id: { value: string } }, { _id: string }> {
    constructor() {
        super(identityNamingConverter);
    }

    public toJSON(entity: { id: { value: string } }) {
        return { _id: entity.id.value };
    }

    public toEntity(schema: { _id: string }) {
        return { id: { value: schema._id } };
    }
}

function makeRepository() {
    const repository = new MongodbRepository(
        { config: jest.fn() } as any,
        new StubMapper(),
        { findOne: jest.fn() } as any,
    );

    return repository as any;
}

describe("MongodbRepository._convertConditionToWhere", () => {
    it("translates 'between' into $gte/$lte", () => {
        const repository = makeRepository();

        expect(repository._convertConditionToWhere("date", "between", [1, 10])).toEqual({
            date: { $gte: 1, $lte: 10 },
        });
    });

    it("translates 'is-null' into $eq: null", () => {
        const repository = makeRepository();

        expect(repository._convertConditionToWhere("deletedAt", "is-null", true)).toEqual({
            deletedAt: { $eq: null },
        });
    });

    it("translates 'intersects' into $elemMatch/$in", () => {
        const repository = makeRepository();

        expect(repository._convertConditionToWhere("tags", "intersects", ["a", "b"])).toEqual({
            tags: { $elemMatch: { $in: ["a", "b"] } },
        });
    });

    it("still throws for a truly unsupported operator", () => {
        const repository = makeRepository();

        expect(() => repository._convertConditionToWhere("field", "unknown-op" as any, 1)).toThrow(
            "Operation 'unknown-op' not supported",
        );
    });
});
