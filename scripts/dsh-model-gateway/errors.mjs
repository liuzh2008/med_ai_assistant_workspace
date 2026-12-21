/**
 * 模型网关统一错误模型：HTTP 状态码 + OpenAI 兼容 error 结构。
 */

export class GatewayError extends Error {
  constructor(status, code, message, { type = 'invalid_request_error', retryAfter } = {}) {
    super(message);
    this.name = 'GatewayError';
    this.status = status;
    this.code = code;
    this.type = type;
    this.retryAfter = retryAfter;
  }
}

export function toOpenAiError(error) {
  if (error instanceof GatewayError) {
    return {
      status: error.status,
      body: {
        error: {
          message: error.message,
          type: error.type,
          code: error.code,
        },
      },
      retryAfter: error.retryAfter,
    };
  }
  return {
    status: 500,
    body: {
      error: {
        message: '模型网关内部错误',
        type: 'server_error',
        code: 'internal_error',
      },
    },
  };
}
