package com.medcomm.app.api;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestControllerAdvice;

import java.util.NoSuchElementException;

/** 统一错误体：前端只认 {"error": "..."}，不解析 Spring 默认错误页。 */
@RestControllerAdvice
public class ApiExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(ApiExceptionHandler.class);

    @ExceptionHandler(IllegalArgumentException.class)
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    public Dto.Error badRequest(IllegalArgumentException e) {
        return new Dto.Error(e.getMessage());
    }

    @ExceptionHandler(NoSuchElementException.class)
    @ResponseStatus(HttpStatus.NOT_FOUND)
    public Dto.Error notFound(NoSuchElementException e) {
        return new Dto.Error(e.getMessage());
    }

    @ExceptionHandler(Exception.class)
    @ResponseStatus(HttpStatus.INTERNAL_SERVER_ERROR)
    public Dto.Error unexpected(Exception e) {
        // 记日志但不把堆栈暴露给前端
        log.error("接口异常", e);
        return new Dto.Error("服务端异常：" + e.getClass().getSimpleName());
    }
}
