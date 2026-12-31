import _ from 'lodash'

const specialKeywords = /debug/

const $LocalStorage = {
  localStorage: null,
  remoteStorage: null,

  clear (keys) {
    // TODO: update this to $errUtils.throwErrByPath() if uncommented
    // throw new Error("Cypress.LocalStorage is missing local and remote storage references!") if not @localStorage or not @remoteStorage

    // make sure we always have an array here with all falsy values removed
    keys = _.compact([].concat(keys))

    const local = this.localStorage
    const remote = this.remoteStorage

    const storages = _.compact([local, remote])

    // we have to iterate over both our remoteIframes localStorage
    // and our window localStorage to remove items from it
    // due to a bug in IE that does not properly propagate
    // changes to an iframes localStorage
    return _.each(storages, (storage) => {
      return _
      .chain(storage)
      .keys()
      .reject(this._isSpecialKeyword)
      .each((item) => {
        if (keys.length) {
          return this._ifItemMatchesAnyKey(item, keys, (key) => {
            return this._removeItem(storage, key)
          })
        }

        return this._removeItem(storage, item)
      })
      .value()
    })
  },

  setStorages (local, remote) {
    this.localStorage = local
    this.remoteStorage = remote

    return this
  },

  unsetStorages () {
    this.localStorage = null
    this.remoteStorage = null

    return this
  },

  _removeItem (storage, item) {
    return storage.removeItem(item)
  },

  _isSpecialKeyword (item) {
    return specialKeywords.test(item)
  },

  // a string key names exactly one item, so `a.b` matches `a.b` but not `aXb`;
  // a RegExp key matches anywhere in the item's name
  _itemMatchesKey (item, key) {
    if (_.isRegExp(key)) {
      return key.test(item)
    }

    return item === key
  },

  _ifItemMatchesAnyKey (item, keys, fn) {
    for (const key of keys) {
      if (this._itemMatchesKey(item, key)) {
        return fn(item)
      }
    }
  },
}

export default $LocalStorage
