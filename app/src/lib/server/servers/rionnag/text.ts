/** Shows what a person typed as plain text: no formatting, links or mention markup. */
export const plainText = (value: string): string => value.replace(/[\\`*_~|<>[\]()#]/g, '\\$&');
