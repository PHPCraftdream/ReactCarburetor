import {IComputedOptions, TComputedReader} from "../../Models/Derived";
import {Computed} from "../Computed";

/**
 * Builds one memoized derived value per key: calls with the same key get the same `Computed`, so
 * every reader of that key shares one evaluation and one subscription to the inputs.
 *
 * ```tsx
 * const todoLabel = keyedComputed((read, id: string) => describe(read(todos).items[id]));
 *
 * render() {
 *     return <span>{this.useComputed(todoLabel(this.props.id))}</span>;
 * }
 * ```
 *
 * There is no cache to size or to clear: values are held weakly here and strongly by whoever
 * subscribes to them. Once nobody does, the garbage collector takes the value, and its key with a
 * small record goes some time later, when the runtime runs finalizers. Neither moment is guaranteed.
 *
 * @param body - runs against a tracking reader and the key; everything it reads becomes a dependency
 * @param options - `equals` judges two results of one key by content instead of by reference
 */
export const keyedComputed = <K extends string | number, R>(
    body: (read: TComputedReader, key: K) => R,
    options?: IComputedOptions<R>
): ((key: K) => Computed<R>) => {
    const values = new Map<K, WeakRef<Computed<R>>>();
    // A key may have been given a new value by the time the old one is collected.
    const collected = new FinalizationRegistry<{key: K; ref: WeakRef<Computed<R>>}>(({key, ref}) => {
        if (values.get(key) === ref) values.delete(key);
    });

    return (key: K): Computed<R> => {
        const known = values.get(key)?.deref();

        if (known !== undefined) {
            return known;
        }

        const value = new Computed<R>(read => body(read, key), options);
        const ref = new WeakRef(value);

        values.set(key, ref);
        collected.register(value, {key, ref});

        return value;
    };
};
