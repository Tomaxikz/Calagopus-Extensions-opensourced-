export const valueAt = (values: Float32Array, count: number, index: number) => {
  let low = 0;
  let high = count - 1;
  while (low < high) {
    const pivot = values[(low + high) >> 1];
    let i = low;
    let j = high;
    while (i <= j) {
      while (values[i] < pivot) i++;
      while (values[j] > pivot) j--;
      if (i <= j) {
        const swap = values[i];
        values[i] = values[j];
        values[j] = swap;
        i++;
        j--;
      }
    }
    if (index <= j) {
      high = j;
    } else if (index >= i) {
      low = i;
    } else {
      break;
    }
  }

  return values[index];
};

export const medianOf = (values: Float32Array, count: number) => valueAt(values, count, count >> 1);

export const sortFew = (values: Float32Array, from: number, count: number) => {
  for (let i = from + 1; i < from + count; i++) {
    const value = values[i];
    let j = i - 1;
    while (j >= from && values[j] > value) {
      values[j + 1] = values[j];
      j--;
    }

    values[j + 1] = value;
  }
};

export const swapInOrder = (values: Float32Array, from: number, count: number, leaving: number, entering: number) => {
  if (leaving === entering) {
    return;
  }

  let low = from;
  let high = from + count - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (values[middle] < leaving) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }

  let at = low;
  const last = from + count - 1;
  if (entering > leaving) {
    while (at < last && values[at + 1] < entering) {
      values[at] = values[at + 1];
      at++;
    }
  } else {
    while (at > from && values[at - 1] > entering) {
      values[at] = values[at - 1];
      at--;
    }
  }

  values[at] = entering;
};
