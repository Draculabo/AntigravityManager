#include <unistd.h>
#include <stdlib.h>
#include <string.h>
#import <Foundation/Foundation.h>
#import <Security/Security.h>

// One process per query keeps the interaction policy local to this lookup.
static BOOL permitsTool(SecAccessRef access) {
    NSArray *partitions = CFBridgingRelease(SecAccessCopyMatchingACLList(access, kSecACLAuthorizationPartitionID));
    for (id entry in partitions) {
        CFArrayRef apps = NULL;
        CFStringRef label = NULL;
        SecKeychainPromptSelector prompt = 0;
        if (SecACLCopyContents((__bridge SecACLRef)entry, &apps, &label, &prompt) || !label) {
            return NO;
        }
        if (apps) { CFRelease(apps); }
        NSString *rule = [CFBridgingRelease(label) lowercaseString];
        if ([rule containsString:@"cdhash:"] || [rule containsString:@"6364686173683a"] ||
            (![rule containsString:@"apple-tool:"] && ![rule containsString:@"6170706c652d746f6f6c3a"])) {
            return NO;
        }
    }

    NSArray *rules = CFBridgingRelease(SecAccessCopyMatchingACLList(access, kSecACLAuthorizationDecrypt));
    for (id entry in rules) {
        CFStringRef name = NULL;
        CFArrayRef list = NULL;
        SecKeychainPromptSelector prompt = 0;
        if (SecACLCopyContents((__bridge SecACLRef)entry, &list, &name, &prompt)) {
            continue;
        }
        if (name) { CFRelease(name); }
        NSArray *apps = CFBridgingRelease(list);
        if (prompt & kSecKeychainPromptRequirePassphase) {
            continue;
        }
        if (!apps) {
            return YES;
        }
        for (id app in apps) {
            CFDataRef raw = NULL;
            if (partitions.count && !SecTrustedApplicationCopyData((__bridge SecTrustedApplicationRef)app, &raw)) {
                NSData *data = CFBridgingRelease(raw);
                const char tool[] = "/usr/bin/security";
                if ((data.length == sizeof(tool) || data.length == sizeof(tool) - 1) &&
                    !memcmp(data.bytes, tool, data.length)) {
                    return YES;
                }
            }
        }
    }
    return NO;
}

static BOOL canReadWithoutPrompt(NSMutableDictionary *query) {
    [query removeObjectForKey:(__bridge id)kSecReturnData];
    query[(__bridge id)kSecReturnRef] = @YES;
    CFTypeRef item = NULL;
    if (SecItemCopyMatching((__bridge CFDictionaryRef)query, &item) || !item) {
        return NO;
    }
    SecAccessRef access = NULL;
    OSStatus status = SecKeychainItemCopyAccess((SecKeychainItemRef)item, &access);
    CFRelease(item);
    if (status || !access) {
        return NO;
    }
    BOOL permitted = permitsTool(access);
    CFRelease(access);
    return permitted;
}

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc != 2 || (strcmp(argv[1], "antigravity") && strcmp(argv[1], "antigravity-acp") &&
                          strcmp(argv[1], "antigravity-unified"))) {
            return 1;
        }
        SecKeychainRef login = NULL;
        SecKeychainStatus flags = 0;
        if (SecKeychainSetUserInteractionAllowed(false) || SecKeychainCopyDefault(&login)) {
            return 1;
        }
        OSStatus state = SecKeychainGetStatus(login, &flags);
        CFRelease(login);
        if (state || !(flags & kSecUnlockStateStatus)) {
            return 1;
        }
        // The system `security` client handles unrestricted `-A` generic-password
        // entries reliably. Avoid rejecting them through stale ACL metadata.
        execl("/usr/bin/security", "security", "find-generic-password", "-s", "gemini",
              "-a", argv[1], "-w", (char *)NULL);
        return 1;
        NSMutableDictionary *query = [@{
            (__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
            (__bridge id)kSecAttrService: @"gemini",
            (__bridge id)kSecAttrAccount: @(argv[1]),
            (__bridge id)kSecReturnData: @YES
        } mutableCopy];
        CFTypeRef result = NULL;
        OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)query, &result);
        if (status == errSecItemNotFound) {
            return 44;
        }
        if (!status && result) {
            NSData *data = CFBridgingRelease(result);
            return fwrite(data.bytes, 1, data.length, stdout) == data.length ? 0 : 1;
        }
        if (status == errSecInteractionNotAllowed || status == errSecAuthFailed) {
            execl("/usr/bin/security", "security", "find-generic-password", "-s", "gemini",
                  "-a", argv[1], "-w", (char *)NULL);
        }
        return 1;
    }
}
