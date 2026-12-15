import { describe, expect, it } from 'vitest';

import {
  cleanJsonSchema,
  type JsonSchemaMap,
  normalizeObjectJsonSchema,
} from '@/modules/proxy-gateway/antigravity/JsonSchemaUtils';

describe('cleanJsonSchema', () => {
  it('keeps named properties and drops nested patternProperties in Gemini tool schemas', () => {
    const source = {
      type: 'object',
      properties: {
        payload: {
          type: 'object',
          properties: { known: { type: 'string' } },
          patternProperties: { '^dynamic_': { type: 'string' } },
        },
      },
    };
    expect(normalizeObjectJsonSchema(source)).toMatchObject({
      properties: { payload: { properties: { known: { type: 'string' } } } },
    });
    expect(JSON.stringify(normalizeObjectJsonSchema(source))).not.toContain('patternProperties');
  });

  it('drops nested boolean sub-schemas and their required entries', () => {
    const schema: JsonSchemaMap = {
      type: 'object',
      properties: {
        blocked: false,
        nested: {
          type: 'object',
          properties: {
            denied: true,
            allowed: { type: 'string' },
          },
          required: ['denied', 'allowed'],
        },
        list: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              excluded: false,
              included: { type: 'number' },
            },
          },
        },
        invalidItems: {
          type: 'array',
          items: false,
        },
      },
      required: ['blocked', 'nested'],
    };

    cleanJsonSchema(schema);

    const properties = schema.properties as Record<string, Record<string, unknown>>;
    expect(properties.blocked).toBeUndefined();
    expect(schema.required).toEqual(['nested']);
    expect((properties.nested.properties as Record<string, unknown>).denied).toBeUndefined();
    expect(properties.nested.required).toEqual(['allowed']);
    expect(
      ((properties.list.items as Record<string, unknown>).properties as Record<string, unknown>)
        .excluded,
    ).toBeUndefined();
    expect(properties.invalidItems.items).toEqual({ type: 'string' });
  });

  it('flattens object definitions without copying malformed definition arrays', () => {
    const schema: JsonSchemaMap = {
      $defs: {
        address: {
          type: 'object',
          properties: {
            street: { type: 'string' },
          },
        },
        malformed: ['not', 'a', 'schema'],
      },
      type: 'object',
      properties: {
        address: { $ref: '#/$defs/address' },
        malformed: { $ref: '#/$defs/malformed' },
      },
    };

    cleanJsonSchema(schema);

    expect(schema).toMatchObject({
      type: 'object',
      properties: {
        address: {
          type: 'object',
          properties: {
            street: { type: 'string' },
          },
        },
        malformed: {
          type: 'string',
          description: 'Schema conversion fallback. Provide this parameter as a string.',
        },
      },
    });
    expect(schema).not.toHaveProperty('$defs');
  });

  it('preserves string enums without rewriting them', () => {
    const enumValues = ['pending', 'running', 'complete'];
    const schema = { type: 'string', enum: enumValues };

    cleanJsonSchema(schema);

    expect(schema.enum).toEqual(enumValues);
  });

  it.each([
    [{ const: 'element' }, { type: 'string', enum: ['element'] }],
    [{ const: 5 }, { type: 'string', enum: ['5'] }],
    [{ const: 1.5 }, { type: 'string', enum: ['1.5'] }],
    [{ const: true }, { type: 'string', enum: ['true'] }],
    [{ const: ['a', 1] }, { type: 'string', enum: ['["a",1]'] }],
    [{ const: { kind: 'element' } }, { type: 'string', enum: ['{"kind":"element"}'] }],
    [{ const: null }, { type: 'string', enum: ['null'] }],
    [{ const: '' }, { type: 'string' }],
  ])('preserves const semantics as a Gemini-compatible enum', (schema, expected) => {
    cleanJsonSchema(schema);

    expect(schema).toEqual(expected);
  });

  it.each([
    [{ type: 'array' }, { type: 'array', items: { type: 'string' } }],
    [{ type: 'ArRaY' }, { type: 'array', items: { type: 'string' } }],
    [
      { type: 'array', items: false },
      { type: 'array', items: { type: 'string' } },
    ],
    [
      { type: 'array', items: 'invalid' },
      { type: 'array', items: { type: 'string' } },
    ],
  ])('supplies Gemini-compatible items to an itemless array schema', (schema, expected) => {
    cleanJsonSchema(schema);

    expect(schema).toEqual(expected);
  });

  it('preserves valid array items instead of replacing them with the fallback', () => {
    const schema: JsonSchemaMap = { type: 'array', items: { type: 'number' } };

    cleanJsonSchema(schema);

    expect(schema).toEqual({ type: 'array', items: { type: 'number' } });
  });

  it.each(['allOf', 'anyOf', 'oneOf'] as const)(
    'preserves valid array items supplied by a collapsed %s branch',
    (keyword) => {
      const schema: JsonSchemaMap = {
        type: 'array',
        [keyword]: [{ type: 'array', items: { type: 'number' } }],
      };

      cleanJsonSchema(schema);

      expect(schema).toEqual({ type: 'array', items: { type: 'number' } });
    },
  );

  it('supplies fallback items to an array derived from a collapsed branch', () => {
    const schema: JsonSchemaMap = {
      anyOf: [{ type: 'array' }],
    };

    cleanJsonSchema(schema);

    expect(schema).toEqual({ type: 'array', items: { type: 'string' } });
  });

  it('supplies fallback items to an itemless array at arbitrary nesting', () => {
    const schema: JsonSchemaMap = {
      type: 'object',
      properties: {
        query: {
          type: 'object',
          properties: {
            where: {
              type: 'array',
              items: { type: 'array' },
            },
          },
        },
      },
    };

    cleanJsonSchema(schema);

    expect(
      (
        (((schema.properties as JsonSchemaMap).query as JsonSchemaMap).properties as JsonSchemaMap)
          .where as JsonSchemaMap
      ).items,
    ).toEqual({ type: 'array', items: { type: 'string' } });
  });

  it('synchronizes a const enum to strings without duplicating an existing value', () => {
    const schema: JsonSchemaMap = {
      type: 'number',
      const: 5,
      enum: [5, 7],
    };

    cleanJsonSchema(schema);

    expect(schema).toEqual({
      type: 'string',
      enum: ['5', '7'],
    });
  });

  it('drops a malformed enum while retaining the string type from const', () => {
    const schema: JsonSchemaMap = {
      const: 'element',
      enum: 'not-an-array',
    };

    cleanJsonSchema(schema);

    expect(schema).toEqual({
      type: 'string',
    });
  });

  it('stringifies enum members and synchronizes every schema type', () => {
    const stringSchema = { type: 'string', enum: [3, 6, 12] };
    const integerSchema = { type: 'integer', enum: [3, 6, 12] };
    const numberSchema = { type: 'number', enum: [0.5, 1.5] };

    cleanJsonSchema(stringSchema);
    cleanJsonSchema(integerSchema);
    cleanJsonSchema(numberSchema);

    expect(stringSchema.enum).toEqual(['3', '6', '12']);
    expect(integerSchema.enum).toEqual(['3', '6', '12']);
    expect(numberSchema.enum).toEqual(['0.5', '1.5']);
    expect(stringSchema.type).toBe('string');
    expect(integerSchema.type).toBe('string');
    expect(numberSchema.type).toBe('string');
  });

  it('stringifies boolean enums on untyped schemas', () => {
    const untypedSchema: JsonSchemaMap = { enum: [true, false] };

    cleanJsonSchema(untypedSchema);

    expect(untypedSchema).toEqual({ type: 'string', enum: ['true', 'false'] });
  });

  it('removes malformed enums and converts union-type enum declarations to strings', () => {
    const malformedSchema: JsonSchemaMap = { type: 'string', enum: 'pending' };
    const unionSchema: JsonSchemaMap = {
      type: ['string', 'null'],
      enum: [3, 6, 12],
    };

    cleanJsonSchema(malformedSchema);
    cleanJsonSchema(unionSchema);

    expect(malformedSchema.enum).toBeUndefined();
    expect(unionSchema).toEqual({ type: 'string', enum: ['3', '6', '12'] });
  });

  it('stringifies null and object enum values and removes only literal empty strings', () => {
    const stringSchema: JsonSchemaMap = { type: 'string', enum: [null, 'only'] };
    const objectSchema: JsonSchemaMap = { enum: [{ a: 1 }] };
    const mixedSchema: JsonSchemaMap = {
      type: 'integer',
      enum: ['', ' ', 2, null, { kind: 'x' }],
    };
    const emptySchema: JsonSchemaMap = { enum: [''] };

    cleanJsonSchema(stringSchema);
    cleanJsonSchema(objectSchema);
    cleanJsonSchema(mixedSchema);
    cleanJsonSchema(emptySchema);

    expect(stringSchema).toEqual({ type: 'string', enum: ['null', 'only'] });
    expect(objectSchema).toEqual({ type: 'string', enum: ['{"a":1}'] });
    expect(mixedSchema).toEqual({
      type: 'string',
      enum: [' ', '2', 'null', '{"kind":"x"}'],
    });
    expect(emptySchema).toEqual({});
  });

  it('combines enum and validation hints into one constraint suffix', () => {
    const schema: JsonSchemaMap = {
      enum: [true, false],
      minimum: 1,
    };

    cleanJsonSchema(schema);

    expect(schema.enum).toEqual(['true', 'false']);
    expect(schema.type).toBe('string');
    expect(schema.description).toContain('min: 1');
    expect((schema.description as string).match(/ \[Constraint: /g)).toHaveLength(1);
  });

  it('preserves numeric enums in nested array object properties', () => {
    const schema: JsonSchemaMap = {
      type: 'object',
      properties: {
        actions: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              delay: { type: 'integer', enum: [3, 6, 12] },
            },
          },
        },
        groups: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              nested: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    delay: { type: 'integer', enum: [3, 6, 12] },
                  },
                },
              },
            },
          },
        },
      },
    };

    cleanJsonSchema(schema);

    const properties = schema.properties as Record<string, Record<string, unknown>>;
    const actionDelay = (properties.actions.items as Record<string, Record<string, unknown>>)
      .properties.delay as Record<string, unknown>;
    const nestedDelay = (
      (
        (properties.groups.items as Record<string, Record<string, unknown>>).properties
          .nested as Record<string, unknown>
      ).items as Record<string, Record<string, unknown>>
    ).properties.delay as Record<string, unknown>;

    expect(actionDelay.enum).toEqual(['3', '6', '12']);
    expect(actionDelay.description).toBeUndefined();
    expect(nestedDelay.enum).toEqual(['3', '6', '12']);
    expect(nestedDelay.description).toBeUndefined();
  });

  it('normalizes every enum member in realistic tool parameters to a string', () => {
    const schema = normalizeObjectJsonSchema({
      type: 'object',
      properties: {
        command: { type: 'string', enum: [1, 2] },
        retry: { type: 'integer', enum: [0, 1] },
        entries: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              mode: { type: 'string', enum: [null, 'safe'] },
            },
          },
        },
      },
    });

    const assertEnumMembersAreStrings = (value: unknown): void => {
      if (Array.isArray(value)) {
        value.forEach(assertEnumMembersAreStrings);
        return;
      }
      if (!value || typeof value !== 'object') {
        return;
      }

      const objectValue = value as Record<string, unknown>;
      if (Array.isArray(objectValue.enum)) {
        expect(objectValue.enum.every((enumValue) => typeof enumValue === 'string')).toBe(true);
      }
      Object.values(objectValue).forEach(assertEnumMembersAreStrings);
    };

    const properties = schema.properties as Record<string, Record<string, unknown>>;
    expect(properties.retry.enum).toEqual(['0', '1']);
    assertEnumMembersAreStrings(schema);
  });
});
