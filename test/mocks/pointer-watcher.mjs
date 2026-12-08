export function getPointerWatcher() {
    return {
        addWatch(_interval, _fn) {
            return { remove() {} };
        },
    };
}
