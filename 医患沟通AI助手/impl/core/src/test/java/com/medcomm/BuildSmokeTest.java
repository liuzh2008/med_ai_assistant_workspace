package com.medcomm;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

/**
 * 工具链自检：证明 Maven / JUnit 5 / AssertJ / JaCoCo 这条链在本机真的能跑通。
 * 这是唯一一个不含业务断言的测试；它存在是为了让"假绿"无法通过——它跑不起来，
 * 后面的业务测试不可能真的通过。
 */
class BuildSmokeTest {

    @Test
    void toolchain_available() {
        assertThat(Runtime.version().feature()).isGreaterThanOrEqualTo(21);
        assertThat("听懂").hasSize(2);
    }
}
