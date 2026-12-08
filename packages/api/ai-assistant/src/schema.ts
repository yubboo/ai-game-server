/**
 * Zod 到 OpenAI Function Calling JSON Schema 轻量化转换器（packages/api/ai-assistant/src/schema.ts）
 * 职责：将 `@ai-game-server/api-mcp` 的 Zod 参数定义转换为标准 JSON Schema 对象，
 *       供任意 OpenAI 兼容 `/chat/completions` 接口的 `tools` 字段使用。
 * 运行环境：Host / Node.js 22+。
 */

import { z, type ZodTypeAny } from "zod";

/**
 * 将常见 Zod 类型（Object / String / Number / Boolean / Array / Optional / Default）转为 JSON Schema。
 */
export function zodToJsonSchema(schema: ZodTypeAny): Record<string, unknown> {
  if (schema instanceof z.ZodDefault) {
    return {
      ...zodToJsonSchema(schema._def.innerType),
      default: schema._def.defaultValue(),
    };
  }
  if (schema instanceof z.ZodOptional) {
    return zodToJsonSchema(schema._def.innerType);
  }
  if (schema instanceof z.ZodString) {
    return { type: "string" };
  }
  if (schema instanceof z.ZodNumber) {
    return { type: "number" };
  }
  if (schema instanceof z.ZodBoolean) {
    return { type: "boolean" };
  }
  if (schema instanceof z.ZodArray) {
    return {
      type: "array",
      items: zodToJsonSchema(schema._def.type),
    };
  }
  if (schema instanceof z.ZodObject) {
    const shape = schema.shape as Record<string, ZodTypeAny>;
    const properties: Record<string, unknown> = {};
    const required: string[] = [];

    for (const [key, field] of Object.entries(shape)) {
      properties[key] = zodToJsonSchema(field);
      const isOptional = field instanceof z.ZodOptional || field instanceof z.ZodDefault;
      if (!isOptional) {
        required.push(key);
      }
    }

    return {
      type: "object",
      properties,
      ...(required.length > 0 ? { required } : {}),
      additionalProperties: false,
    };
  }

  return { type: "object", properties: {} };
}
