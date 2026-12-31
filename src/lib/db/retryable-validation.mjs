export function createRetryableValidation(validate) {
  let validation = null;
  return async (client) => {
    if (!validation) validation = Promise.resolve().then(() => validate(client));
    const currentValidation = validation;
    try {
      await currentValidation;
    } catch (error) {
      if (validation === currentValidation) validation = null;
      throw error;
    }
  };
}
