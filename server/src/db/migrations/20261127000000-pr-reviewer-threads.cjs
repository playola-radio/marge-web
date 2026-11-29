"use strict";

/**
 * The PR reviewer's ask threads (design 004): one row per conversation, which
 * is also the ask worker's job (status, lease and attempt), and its messages
 * in order. Threads cascade on run delete; messages cascade on thread delete.
 * CommonJS (.cjs) because sequelize-cli require()s migration files.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    const timestamp = { type: Sequelize.DATE, allowNull: false };
    const id = {
      type: Sequelize.UUID,
      primaryKey: true,
      allowNull: false,
      defaultValue: Sequelize.literal("gen_random_uuid()"),
    };

    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        "pr_reviewer_threads",
        {
          id,
          run_id: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: "pr_reviewer_runs", key: "id" },
            onDelete: "CASCADE",
          },
          user_email: { type: Sequelize.TEXT, allowNull: false },
          anchor: { type: Sequelize.JSONB, allowNull: false },
          status: { type: Sequelize.TEXT, allowNull: false },
          activity: { type: Sequelize.TEXT, allowNull: true },
          failure: { type: Sequelize.TEXT, allowNull: true },
          resolved_at: { type: Sequelize.DATE, allowNull: true },
          lease_token: { type: Sequelize.UUID, allowNull: true },
          lease_expires_at: { type: Sequelize.DATE, allowNull: true },
          attempt: {
            type: Sequelize.INTEGER,
            allowNull: false,
            defaultValue: 0,
          },
          created_at: timestamp,
          updated_at: timestamp,
        },
        { transaction },
      );
      await queryInterface.addIndex(
        "pr_reviewer_threads",
        ["run_id", "user_email", "created_at"],
        { name: "pr_reviewer_threads_run_user_created", transaction },
      );
      await queryInterface.addIndex(
        "pr_reviewer_threads",
        ["status", "lease_expires_at"],
        { name: "pr_reviewer_threads_status_lease", transaction },
      );

      await queryInterface.createTable(
        "pr_reviewer_thread_messages",
        {
          id,
          thread_id: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: "pr_reviewer_threads", key: "id" },
            onDelete: "CASCADE",
          },
          seq: { type: Sequelize.INTEGER, allowNull: false },
          role: { type: Sequelize.TEXT, allowNull: false },
          body: { type: Sequelize.TEXT, allowNull: false },
          lookups: { type: Sequelize.JSONB, allowNull: true },
          model: { type: Sequelize.TEXT, allowNull: true },
          created_at: timestamp,
        },
        { transaction },
      );
      await queryInterface.addIndex(
        "pr_reviewer_thread_messages",
        ["thread_id", "seq"],
        {
          name: "pr_reviewer_thread_messages_thread_seq_unique",
          unique: true,
          transaction,
        },
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.dropTable("pr_reviewer_thread_messages", {
        transaction,
      });
      await queryInterface.dropTable("pr_reviewer_threads", { transaction });
    });
  },
};
