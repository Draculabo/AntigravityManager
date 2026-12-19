import { setTimeout as delay } from 'node:timers/promises';

/** Verify the actual official renderer; never retain its account text in the report. */
export async function verifyClientIdentity(
  browser,
  email,
  signedIn,
  { rendererRetried = false, completeSetup = false, readTermsAcceptance } = {},
) {
  const deadline = Date.now() + 30000;
  let page;
  while (!page && Date.now() < deadline) {
    page = browser
      .contexts()
      .flatMap((context) => context.pages())
      .find((candidate) => /^(file|vscode-file|https?):/.test(candidate.url()));
    if (!page) {
      await delay(500);
    }
  }
  if (!page) {
    const error = new Error('Official client renderer did not open');
    error.code = 'client-renderer-unavailable';
    error.clientPages = browser
      .contexts()
      .flatMap((context) => context.pages())
      .map((candidate) => new URL(candidate.url()).protocol);
    error.clientFailures = await Promise.all(
      browser
        .contexts()
        .flatMap((context) => context.pages())
        .slice(0, 3)
        .map(async (candidate) => {
          let frames = [];
          let localNavigationError;
          const session = await candidate.context().newCDPSession(candidate);
          try {
            const { frameTree } = await session.send('Page.getFrameTree');
            if (frameTree.frame.unreachableUrl) {
              const failedUrl = new URL(frameTree.frame.unreachableUrl);
              if (failedUrl.protocol === 'https:' && failedUrl.hostname === '127.0.0.1') {
                const navigation = await Promise.race([
                  session.send('Page.navigate', { url: failedUrl.href }),
                  delay(5000).then(() => ({ errorText: 'diagnostic-navigation-timeout' })),
                ]);
                localNavigationError = navigation.errorText ?? null;
              }
            }
            frames = [frameTree.frame.url, frameTree.frame.unreachableUrl]
              .filter(Boolean)
              .map((value) => {
                const url = new URL(value);
                return {
                  protocol: url.protocol,
                  host: url.host,
                  resource: /^(file|vscode-file|https?):$/.test(url.protocol)
                    ? url.pathname.split('/').at(-1)
                    : undefined,
                };
              });
          } finally {
            await session.detach().catch(() => {});
          }
          return {
            protocol: new URL(candidate.url()).protocol,
            frames,
            localNavigationError,
            errorCodes: await candidate
              .evaluate(() => [...new Set(document.body?.innerText.match(/ERR_[A-Z_]+/g) ?? [])])
              .catch(() => []),
          };
        }),
    );
    if (
      !rendererRetried &&
      browser
        .contexts()
        .flatMap((context) => context.pages())
        .some((candidate) => candidate.url().startsWith('https:'))
    ) {
      const recovered = await verifyClientIdentity(browser, email, signedIn, {
        rendererRetried: true,
        completeSetup,
        readTermsAcceptance,
      });
      return { ...recovered, rendererRecoveredFromInitialFailure: true };
    }
    throw error;
  }
  await page.waitForFunction(() => document.body?.innerText.trim().length > 0, undefined, {
    timeout: 30000,
  });
  if (completeSetup) {
    for (let step = 0; step < 8; step++) {
      const next = page.getByRole('button', { name: 'Next', exact: true });
      if (!(await next.isVisible())) {
        break;
      }
      await next.click({ timeout: 3000 });
      await delay(750);
    }
    const finish = page.getByRole('button', { name: 'Finish', exact: true });
    if (await finish.isVisible()) {
      const consent = page.getByRole('checkbox');
      if ((await consent.count()) === 1) {
        await consent.uncheck();
      }
      await finish.click({ timeout: 3000 });
      await delay(3000);
    }
  }
  const identity = page.getByText(email, { exact: false }).filter({ visible: true }).first();
  let visible = await identity.isVisible().catch(() => false);
  async function revealAccountPanel() {
    const accountButton = page
      .getByRole('button', { name: /^(Accounts?|Manage Account|Quick Settings Panel|Profile)$/i })
      .first();
    if (await accountButton.isVisible().catch(() => false)) {
      await accountButton.click();
      return true;
    }
    const settings = page.getByRole('button', { name: 'Settings', exact: true });
    if (await settings.isVisible().catch(() => false)) {
      await settings.click();
      return true;
    }
    return false;
  }
  let accountPanelOpened = visible;
  let termsSubmitted = false;
  const authenticationDeadline = Date.now() + 60000;
  let authenticated = false;
  let screen;
  let termsAcceptance;
  while (Date.now() < authenticationDeadline) {
    visible = await identity.isVisible().catch(() => false);
    authenticated = await signedIn();
    screen = await page.evaluate(() => {
      const text = document.body.innerText;
      return {
        onboarding: /Welcome|Get started|Set up|Next/i.test(text),
        signInRequired: /Sign in|Log in|Continue with Google/i.test(text),
        authenticating: /Authenticating/i.test(text),
        termsRequired:
          /Accept and continue/i.test(text) ||
          (/Google Antigravity Terms of Service/i.test(text) &&
            /Google Privacy Policy/i.test(text) &&
            [...document.querySelectorAll('button')].some(
              (button) =>
                button.getClientRects().length && button.textContent.trim() === 'Continue',
            )),
        textLength: text.length,
      };
    });
    if (completeSetup && screen.termsRequired && !termsSubmitted) {
      const dialog = page
        .getByRole('dialog')
        .filter({ hasText: /Google Antigravity Terms of Service/i })
        .filter({ hasText: /Google Privacy Policy/i })
        .filter({ hasText: /Interactions data/i });
      const proceed = dialog.getByRole('button', { name: 'Continue', exact: true });
      if ((await dialog.count()) === 1 && (await proceed.isVisible())) {
        const boxes = dialog.getByRole('checkbox');
        const count = await boxes.count();
        if (count > 0) {
          for (const box of await dialog
            .getByRole('checkbox', { name: /Interactions data/i })
            .all()) {
            await box.uncheck({ timeout: 3000 });
          }
          if ((await dialog.getByRole('checkbox', { checked: true }).count()) === 0) {
            // IDE 2.10 can leave this dialog open after a pointer click.
            await proceed.press('Enter', { timeout: 3000 });
            termsSubmitted = true;
            await delay(500);
            continue;
          }
        }
      }
    }
    termsAcceptance = await readTermsAcceptance?.();
    if (
      (!readTermsAcceptance || termsAcceptance?.state === 'recorded') &&
      !screen.termsRequired &&
      (authenticated || (visible && !screen.authenticating && !screen.signInRequired))
    ) {
      break;
    }
    if (!visible && !accountPanelOpened && !screen.termsRequired) {
      accountPanelOpened = await revealAccountPanel();
    }
    await delay(500);
  }
  const result = {
    clientWindow: true,
    clientIdentityVisible: visible,
    clientSignedIn: authenticated,
    ...(readTermsAcceptance ? { clientTermsAcceptance: termsAcceptance } : {}),
    clientIdentityConfirmed:
      (!readTermsAcceptance || termsAcceptance?.state === 'recorded') &&
      !screen.termsRequired &&
      (authenticated || (visible && !screen.authenticating && !screen.signInRequired)),
    clientVerification:
      visible &&
      !screen.termsRequired &&
      (!readTermsAcceptance || termsAcceptance?.state === 'recorded')
        ? 'identity-visible'
        : 'credentials-and-window-only',
  };
  if (!visible || screen.termsRequired) {
    result.clientScreen = screen;
  }
  return result;
}
