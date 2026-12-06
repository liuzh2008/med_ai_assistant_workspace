package com.medcomm.app;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

/**
 * 单端口应用：/api/** 是接口，其余路径交给前端静态资源（Vue 用 hash 路由，不需要服务端 fallback）。
 */
@SpringBootApplication
public class MedCommApplication {

    public static void main(String[] args) {
        SpringApplication.run(MedCommApplication.class, args);
    }
}
