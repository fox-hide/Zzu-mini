const demo = require('../../utils/demo');

Component({
  data: {
    show: false,
  },

  lifetimes: {
    attached() {
      this.sync();
    },
  },

  pageLifetimes: {
    show() {
      this.sync();
    },
  },

  methods: {
    sync() {
      this.setData({ show: demo.isDemoMode() });
    },
  },
});
