/** Set while building the copy that strangers use, so it never claims to run on the reader's computer. */
export const HOSTED = process.env.NEXT_PUBLIC_DROP_HOSTED === "1";
