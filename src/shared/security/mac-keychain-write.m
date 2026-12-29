#include <unistd.h>
#include <string.h>
#import <Foundation/Foundation.h>
#import <Security/Security.h>

static BOOL allowedAccount(const char *account) {
    return account && (!strcmp(account, "antigravity") ||
                       !strcmp(account, "antigravity-acp") ||
                       !strcmp(account, "antigravity-unified"));
}

static NSString *partitionPlistHex(void) {
    NSString *plist = @"<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"
                      "<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" "
                      "\"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n"
                      "<plist version=\"1.0\">\n<dict>\n\t<key>Partitions</key>\n"
                      "\t<array>\n\t\t<string>apple-tool:</string>\n"
                      "\t\t<string>apple:</string>\n\t\t<string>unsigned:</string>\n"
                      "\t\t<string>teamid:EQHXZ8M8AV</string>\n\t</array>\n</dict>\n</plist>\n";
    NSData *data = [plist dataUsingEncoding:NSUTF8StringEncoding];
    const unsigned char *bytes = data.bytes;
    NSMutableString *hex = [NSMutableString stringWithCapacity:data.length * 2];
    for (NSUInteger i = 0; i < data.length; i++) {
        [hex appendFormat:@"%02x", bytes[i]];
    }
    return hex;
}

static BOOL createAccess(SecAccessRef *outAccess, BOOL includePartition) {
    SecAccessRef access = NULL;
    if (SecAccessCreate(CFSTR("gemini"), NULL, &access) != errSecSuccess || !access) {
        return NO;
    }

    CFArrayRef acls = SecAccessCopyMatchingACLList(access, kSecACLAuthorizationDecrypt);
    if (!acls) {
        CFRelease(access);
        return NO;
    }
    CFIndex count = CFArrayGetCount(acls);
    for (CFIndex i = 0; i < count; i++) {
        SecACLRef acl = (SecACLRef)CFArrayGetValueAtIndex(acls, i);
        if (!acl || SecACLSetContents(acl, NULL, CFSTR("gemini"), 0) != errSecSuccess) {
            CFRelease(acls);
            CFRelease(access);
            return NO;
        }
    }
    CFRelease(acls);

    if (includePartition) {
        CFStringRef descriptor = (__bridge CFStringRef)partitionPlistHex();
        SecACLRef partitionAcl = NULL;
        if (SecACLCreateWithSimpleContents(access, NULL, descriptor, 0, &partitionAcl) != errSecSuccess || !partitionAcl) {
            CFRelease(access);
            return NO;
        }
        CFStringRef tag = kSecACLAuthorizationPartitionID;
        CFArrayRef tags = CFArrayCreate(NULL, (const void **)&tag, 1, &kCFTypeArrayCallBacks);
        OSStatus status = tags ? SecACLUpdateAuthorizations(partitionAcl, tags) : errSecAllocate;
        if (tags) CFRelease(tags);
        CFRelease(partitionAcl);
        if (status != errSecSuccess) {
            CFRelease(access);
            return NO;
        }
    }
    *outAccess = access;
    return YES;
}

static BOOL addItem(CFStringRef service, CFStringRef account, CFDataRef secret, SecAccessRef access) {
    const void *keys[] = { kSecClass, kSecAttrService, kSecAttrAccount, kSecAttrLabel, kSecValueData, kSecAttrAccess };
    const void *values[] = { kSecClassGenericPassword, service, account, service, secret, access };
    CFDictionaryRef query = CFDictionaryCreate(NULL, keys, values, 6, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
    if (!query) return NO;
    OSStatus status = SecItemAdd(query, NULL);
    CFRelease(query);
    return status == errSecSuccess;
}

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        BOOL deleteOnly = argc == 3 && !strcmp(argv[1], "--delete");
        const char *accountName = deleteOnly ? argv[2] : (argc == 2 ? argv[1] : NULL);
        if (!allowedAccount(accountName)) return 1;
        NSData *secret = [[NSFileHandle fileHandleWithStandardInput] readDataToEndOfFile];
        if (!deleteOnly && !secret.length) return 1;

        SecKeychainRef keychain = NULL;
        SecKeychainStatus flags = 0;
        if (SecKeychainCopyDefault(&keychain) != errSecSuccess || !keychain) return 1;
        OSStatus status = SecKeychainGetStatus(keychain, &flags);
        CFRelease(keychain);
        if (status != errSecSuccess || !(flags & kSecUnlockStateStatus) || !(flags & kSecWritePermStatus)) return 1;

        SecKeychainSetUserInteractionAllowed(false);
        CFStringRef service = CFSTR("gemini");
        CFStringRef account = CFStringCreateWithCString(NULL, accountName, kCFStringEncodingUTF8);
        CFDataRef value = CFDataCreate(NULL, secret.bytes, secret.length);
        if (!account || (!deleteOnly && !value)) {
            if (account) CFRelease(account);
            if (value) CFRelease(value);
            return 1;
        }
        const void *keys[] = { kSecClass, kSecAttrService, kSecAttrAccount };
        const void *values[] = { kSecClassGenericPassword, service, account };
        CFDictionaryRef deleteQuery = CFDictionaryCreate(NULL, keys, values, 3, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
        if (deleteQuery) {
            OSStatus deleteStatus = SecItemDelete(deleteQuery);
            CFRelease(deleteQuery);
            if (deleteOnly) {
                CFRelease(account);
                return deleteStatus == errSecSuccess || deleteStatus == errSecItemNotFound ? 0 : 1;
            }
        }

        SecAccessRef access = NULL;
        BOOL ok = createAccess(&access, YES);
        if (ok) ok = addItem(service, account, value, access);
        if (access) CFRelease(access);
        if (!ok) {
            ok = createAccess(&access, NO);
            if (ok) ok = addItem(service, account, value, access);
            if (access) CFRelease(access);
        }
        if (!ok) ok = addItem(service, account, value, NULL);
        CFRelease(account);
        CFRelease(value);
        return ok ? 0 : 1;
    }
}
