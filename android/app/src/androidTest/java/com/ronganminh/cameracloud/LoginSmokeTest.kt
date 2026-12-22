package com.ronganminh.cameracloud

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Emulator smoke test (CI): the app starts signed out on the login screen, and the create-account form
 * enforces the same rules as the server before anything is sent. Makes no network call.
 */
@RunWith(AndroidJUnit4::class)
class LoginSmokeTest {
    @get:Rule
    val rule = createAndroidComposeRule<MainActivity>()

    @Test
    fun startsOnLoginAndValidatesSignUp() {
        rule.onNodeWithTag("username").assertIsDisplayed()
        rule.onNodeWithTag("password").assertIsDisplayed()
        rule.onNodeWithTag("submit").assertIsNotEnabled()

        rule.onNodeWithTag("switch-mode").performClick()
        rule.onNodeWithTag("username").performTextInput("ab")
        rule.onNodeWithTag("password").performTextInput("abcd")
        rule.onNodeWithTag("submit").assertIsNotEnabled() // username too short

        rule.onNodeWithTag("username").performTextInput("c")
        rule.onNodeWithTag("submit").assertIsEnabled()
    }
}
