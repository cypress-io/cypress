import $ from 'jquery'
import _ from 'lodash'

// wrap the object in jquery
function wrap (obj) {
  return $(obj)
}

const query = (selector, context) => {
  // @ts-expect-error - $.fn.init is not declared in the jQuery types
  return new $.fn.init(selector, context)
}

// pull out the raw elements if this is wrapped
export const unwrap = function (obj) {
  if (isJquery(obj)) {
    // return an array of elements
    return obj.toArray()
  }

  return obj
}

export const isJquery = (obj: any): obj is JQuery<any> => {
  let hasJqueryProperty = false

  try {
    hasJqueryProperty = obj && ('jquery' in obj || obj.jquery)
  } catch (e) {
    // `in` throws a TypeError on a primitive such as a string and a
    // SecurityError on a cross-origin window, and a chai assertion's proxy
    // throws on the unknown `jquery` property. None of these is a jQuery
    // object.
  }

  // does it have the jquery property and does this
  // instance have a constructor with a jquery property
  // on its prototype?
  // an HTML element with id="jquery" will show up
  // as the jquery property of the window constructor
  // for actual jquery, it should be the version number
  // so we ensure that it is a string (rather than HTML element)
  return !!hasJqueryProperty && typeof _.get(obj, 'constructor.prototype.jquery') === 'string'
}

export default {
  isJquery,
  unwrap,
  query,
  wrap,
}
